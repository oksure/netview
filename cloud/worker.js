// Optional, native Worker subrouter. No bindings are shared with inference.
export const LIMITS = Object.freeze({projects: 3, bytes: 50_000_000, projectBytes: 12 * 1024 * 1024, writesPerDay: 30});
const PREFIX = '/api/cloud';
const SESSION = '__Host-netview-cloud';
const OAUTH = '__Host-netview-oauth';
const HOUR = 3600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const encoder = new TextEncoder();

class Failure extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const fail = (status, code) => { throw new Failure(status, code); };
const now = () => Math.floor(Date.now() / 1000);
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const hash = async value => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
const cookie = (key, value, age) => `${key}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
const keyFor = (owner, id) => `private/${owner}/${id}.json`;

function response(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {status, headers: {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin', ...extra,
  }});
}

export function cloudConfigured(env) {
  try {
    const url = new URL(env.CLOUD_ORIGIN);
    return env.CLOUD_ENABLED === 'true' && url.protocol === 'https:' && url.origin === env.CLOUD_ORIGIN &&
      typeof env.CLOUD_GITHUB_CLIENT_ID === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(env.CLOUD_GITHUB_CLIENT_ID) &&
      typeof env.CLOUD_GITHUB_CLIENT_SECRET === 'string' && env.CLOUD_GITHUB_CLIENT_SECRET.trim().length >= 20 &&
      typeof env.CLOUD_DB?.prepare === 'function' && typeof env.CLOUD_DB?.batch === 'function' &&
      ['get', 'put', 'delete'].every(method => typeof env.CLOUD_BUCKET?.[method] === 'function');
  } catch { return false; }
}

function cookies(request, name) {
  const entries = (request.headers.get('Cookie') ?? '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(`${name}=`));
  return entries.length === 1 ? entries[0].slice(name.length + 1) : '';
}

function sameOrigin(request, env, write) {
  const origin = request.headers.get('Origin');
  if (new URL(request.url).origin !== env.CLOUD_ORIGIN || (origin && origin !== env.CLOUD_ORIGIN) ||
      (write && origin !== env.CLOUD_ORIGIN) ||
      ![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site'))) fail(403, 'same_origin_required');
}

async function readText(body, max) {
  const length = body.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > max)) fail(413, 'body_too_large');
  if (!body.body) fail(400, 'empty_body');
  const reader = body.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); fail(413, 'body_too_large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { fail(400, 'invalid_utf8'); }
}

async function jsonBody(request, max) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') fail(415, 'json_required');
  const source = await readText(request, max);
  try { return JSON.parse(source); } catch { fail(400, 'invalid_json'); }
}

async function auth(request, env) {
  const token = cookies(request, SESSION);
  if (!TOKEN.test(token)) fail(401, 'sign_in_required');
  const session = await env.CLOUD_DB.prepare(`SELECT a.owner, a.login, a.deleting FROM cloud_sessions s
    JOIN cloud_accounts a ON a.owner = s.owner WHERE s.token = ? AND s.expires > ?`).bind(await hash(token), now()).first();
  if (!session) fail(401, 'sign_in_required');
  return session;
}

async function upstream(url, options, max = 16384) {
  const result = await fetch(url, {...options, redirect: 'manual', signal: AbortSignal.timeout(15000)});
  if (!result.ok) fail(502, 'identity_unavailable');
  try { return JSON.parse(await readText(result, max)); } catch { fail(502, 'identity_unavailable'); }
}

async function start(request, env) {
  const state = random(), verifier = random();
  await env.CLOUD_DB.prepare('DELETE FROM cloud_oauth WHERE expires <= ?').bind(now()).run();
  await env.CLOUD_DB.prepare('DELETE FROM cloud_daily_writes WHERE day < ?').bind(new Date().toISOString().slice(0, 10)).run();
  const row = await env.CLOUD_DB.prepare(`INSERT INTO cloud_oauth (state, verifier, expires)
    SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM cloud_oauth) < 100 RETURNING state`)
    .bind(await hash(state), verifier, now() + 300).first();
  if (!row) fail(429, 'sign_in_busy');
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({client_id: env.CLOUD_GITHUB_CLIENT_ID,
    redirect_uri: `${env.CLOUD_ORIGIN}${PREFIX}/oauth/callback`, state,
    code_challenge: await hash(verifier), code_challenge_method: 'S256'}).toString();
  // No repo/email scope. The authorization code and temporary token never reach the app.
  return response({url: url.href}, 200, {'Set-Cookie': cookie(OAUTH, state, 300)});
}

async function callback(request, env) {
  const url = new URL(request.url), state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  const browserState = cookies(request, OAUTH);
  if (url.origin !== env.CLOUD_ORIGIN || !TOKEN.test(state ?? '') || state !== browserState ||
      url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('code').length > 1) fail(400, 'invalid_oauth_state');
  const flow = await env.CLOUD_DB.prepare('DELETE FROM cloud_oauth WHERE state = ? AND expires > ? RETURNING verifier')
    .bind(await hash(state), now()).first();
  if (!flow || !code || !/^[A-Za-z0-9_-]{1,256}$/.test(code) || url.searchParams.has('error')) fail(400, 'invalid_oauth_state');
  const token = await upstream('https://github.com/login/oauth/access_token', {
    method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'},
    body: new URLSearchParams({client_id: env.CLOUD_GITHUB_CLIENT_ID, client_secret: env.CLOUD_GITHUB_CLIENT_SECRET,
      redirect_uri: `${env.CLOUD_ORIGIN}${PREFIX}/oauth/callback`, code, code_verifier: flow.verifier}),
  });
  if (token.error || token.token_type?.toLowerCase() !== 'bearer' || typeof token.access_token !== 'string' ||
      !/^[A-Za-z0-9_]{10,512}$/.test(token.access_token) || token.scope !== '') fail(502, 'identity_unavailable');
  const identity = await upstream('https://api.github.com/user', {headers: {
    Authorization: `Bearer ${token.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'NetView-private-cloud',
    'X-GitHub-Api-Version': '2022-11-28',
  }});
  if (!Number.isSafeInteger(identity.id) || identity.id < 1 || typeof identity.login !== 'string' ||
      !/^[A-Za-z0-9-]{1,39}$/.test(identity.login)) fail(502, 'identity_unavailable');
  const owner = String(identity.id), session = random(), digest = await hash(session), timestamp = now();
  // Bound sessions and prune expired sessions on login. D1 batch is transactional.
  await env.CLOUD_DB.batch([
    env.CLOUD_DB.prepare(`INSERT INTO cloud_accounts (owner, login) VALUES (?, ?)
      ON CONFLICT(owner) DO UPDATE SET login = excluded.login`).bind(owner, identity.login),
    env.CLOUD_DB.prepare('DELETE FROM cloud_sessions WHERE expires <= ?').bind(timestamp),
    env.CLOUD_DB.prepare(`DELETE FROM cloud_sessions WHERE owner = ? AND token NOT IN
      (SELECT token FROM cloud_sessions WHERE owner = ? ORDER BY expires DESC, token LIMIT 4)`).bind(owner, owner),
    env.CLOUD_DB.prepare('INSERT INTO cloud_sessions (token, owner, expires) VALUES (?, ?, ?)').bind(digest, owner, timestamp + HOUR),
  ]);
  const nonce = random();
  const headers = new Headers({'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, private',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`});
  headers.append('Set-Cookie', cookie(SESSION, session, HOUR));
  headers.append('Set-Cookie', cookie(OAUTH, '', 0));
  // CLOUD_ORIGIN is parsed configuration, not URL/user content; escape HTML anyway.
  const origin = JSON.stringify(env.CLOUD_ORIGIN).replaceAll('<', '\\u003c');
  return new Response(`<!doctype html><title>Signed in</title><p>Signed in. You can close this window.</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage({type:'netview-cloud-auth'},${origin});window.close()}</script>`, {headers});
}

async function mutate(env, owner, write, action, deleting = false) {
  const mutation = crypto.randomUUID(), day = new Date().toISOString().slice(0, 10);
  const row = await env.CLOUD_DB.prepare(`UPDATE cloud_accounts SET mutation = ?
    WHERE owner = ? AND mutation IS NULL ${deleting ? '' : 'AND deleting = 0'}
    RETURNING owner`).bind(mutation, owner).first();
  if (!row) fail(409, 'account_busy_or_write_limit');
  try {
    if (write) {
      await env.CLOUD_DB.prepare('DELETE FROM cloud_daily_writes WHERE day < ?').bind(day).run();
      const budget = await env.CLOUD_DB.prepare(`INSERT INTO cloud_daily_writes (identity, day, writes) VALUES (?, ?, 1)
        ON CONFLICT(identity) DO UPDATE SET writes = writes + 1 WHERE writes < 30 RETURNING writes`)
        .bind(await hash(`${day}:${owner}`), day).first();
      if (!budget) fail(409, 'account_busy_or_write_limit');
    }
    return await action();
  }
  finally {
    // Never expire a lock: a slow/ambiguous R2 write must not overlap deletion.
    await env.CLOUD_DB.prepare('UPDATE cloud_accounts SET mutation = NULL WHERE owner = ? AND mutation = ?')
      .bind(owner, mutation).run();
  }
}

async function projects(request, env, account, id) {
  const db = env.CLOUD_DB, owner = account.owner;
  if (account.deleting) fail(409, 'account_deleting');
  if (id && !UUID.test(id)) fail(404, 'project_not_found');
  if (!id && request.method === 'GET') {
    const rows = await db.prepare('SELECT id, name, bytes, state, created FROM cloud_projects WHERE owner = ? ORDER BY created DESC, id')
      .bind(owner).all();
    return response({projects: rows.results, limits: LIMITS});
  }
  if (!id && request.method === 'POST') {
    const input = await jsonBody(request, LIMITS.projectBytes + 4096);
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).sort().join(',') !== 'name,snapshot' ||
        typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100 || /[\u0000-\u001f\u007f]/.test(input.name) ||
        !input.snapshot || input.snapshot.format !== 'netview-session' || input.snapshot.version !== 1 ||
        Object.keys(input.snapshot).sort().join(',') !== 'format,graph,version,view' ||
        !input.snapshot.graph || !input.snapshot.view) fail(400, 'invalid_project');
    // Opaque JSON, never rendered/executed by the server; the UI applies session.js validation on restore.
    const source = JSON.stringify(input.snapshot), size = encoder.encode(source).byteLength;
    if (size > LIMITS.projectBytes) fail(413, 'body_too_large');
    return mutate(env, owner, true, async () => {
      const project = crypto.randomUUID(), timestamp = now();
      const reserved = await db.prepare(`INSERT INTO cloud_projects (id, owner, name, bytes, state, created)
        SELECT ?, ?, ?, ?, 'pending', ? WHERE
        (SELECT COUNT(*) FROM cloud_projects WHERE owner = ?) < 3 AND
        (SELECT COALESCE(SUM(bytes), 0) FROM cloud_projects WHERE owner = ?) + ? <= 50000000 RETURNING id`)
        .bind(project, owner, input.name.trim(), size, timestamp, owner, owner, size).first();
      if (!reserved) fail(409, 'storage_quota');
      const object = await env.CLOUD_BUCKET.put(keyFor(owner, project), source, {httpMetadata: {contentType: 'application/json'}});
      if (!object || object.key !== keyFor(owner, project) || object.size !== size) fail(503, 'storage_unavailable');
      const committed = await db.prepare("UPDATE cloud_projects SET state = 'ready' WHERE id = ? AND owner = ? AND state = 'pending' RETURNING id")
        .bind(project, owner).first();
      if (!committed) fail(503, 'storage_unavailable');
      return response({project: {id: project, name: input.name.trim(), bytes: size, state: 'ready', created: timestamp}}, 201);
    });
  }
  if (id && ['GET', 'DELETE'].includes(request.method)) {
    const row = await db.prepare('SELECT id, state, bytes FROM cloud_projects WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) fail(404, 'project_not_found');
    if (request.method === 'GET') {
      if (row.state !== 'ready') fail(409, 'project_incomplete');
      const object = await env.CLOUD_BUCKET.get(keyFor(owner, id));
      if (!object || object.size !== row.bytes) fail(503, 'storage_unavailable');
      return new Response(object.body, {headers: {'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(row.bytes), 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'attachment; filename="network-session.json"', 'Cross-Origin-Resource-Policy': 'same-origin'}});
    }
    return mutate(env, owner, false, async () => {
      await env.CLOUD_BUCKET.delete(keyFor(owner, id));
      await db.prepare('DELETE FROM cloud_projects WHERE id = ? AND owner = ?').bind(id, owner).run();
      return response({deleted: true});
    });
  }
  fail(405, 'method_not_allowed');
}

async function deleteAccount(env, owner) {
  return mutate(env, owner, false, async () => {
    await env.CLOUD_DB.prepare('UPDATE cloud_accounts SET deleting = 1 WHERE owner = ?').bind(owner).run();
    const rows = await env.CLOUD_DB.prepare('SELECT id FROM cloud_projects WHERE owner = ?').bind(owner).all();
    // Keep *all* metadata until every private deletion succeeds, so a partial
    // failure can be retried. Never use bucket-wide list/delete or client keys.
    for (const row of rows.results) await env.CLOUD_BUCKET.delete(keyFor(owner, row.id));
    await env.CLOUD_DB.batch([
      env.CLOUD_DB.prepare('DELETE FROM cloud_projects WHERE owner = ?').bind(owner),
      env.CLOUD_DB.prepare('DELETE FROM cloud_sessions WHERE owner = ?').bind(owner),
      env.CLOUD_DB.prepare('DELETE FROM cloud_accounts WHERE owner = ?').bind(owner),
    ]);
    return response({deleted: true}, 200, {'Set-Cookie': cookie(SESSION, '', 0)});
  }, true);
}

export async function handleCloud(request, env) {
  const path = new URL(request.url).pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return response({error: 'not_found'}, 404);
  if (!cloudConfigured(env)) return response({enabled: false, error: 'cloud_disabled'}, path === `${PREFIX}/status` && request.method === 'GET' ? 200 : 503);
  try {
    if (path === `${PREFIX}/oauth/callback` && request.method === 'GET') return await callback(request, env);
    sameOrigin(request, env, !['GET', 'HEAD'].includes(request.method));
    if (path === `${PREFIX}/oauth/start` && request.method === 'POST') return await start(request, env);
    let account;
    try { account = await auth(request, env); }
    catch (error) {
      if (path === `${PREFIX}/status` && request.method === 'GET' && error.status === 401) return response({enabled: true, account: null, limits: LIMITS});
      throw error;
    }
    if (path === `${PREFIX}/status` && request.method === 'GET') return response({enabled: true, account: {login: account.login, deleting: Boolean(account.deleting)}, limits: LIMITS});
    if (path === `${PREFIX}/logout` && request.method === 'POST') {
      await env.CLOUD_DB.prepare('DELETE FROM cloud_sessions WHERE token = ?').bind(await hash(cookies(request, SESSION))).run();
      return response({signedOut: true}, 200, {'Set-Cookie': cookie(SESSION, '', 0)});
    }
    if (path === `${PREFIX}/account` && request.method === 'DELETE') return await deleteAccount(env, account.owner);
    const match = path.match(/^\/api\/cloud\/projects(?:\/([^/]+))?$/);
    if (match) return await projects(request, env, account, match[1]);
    return response({error: 'not_found'}, 404);
  } catch (error) {
    // Never echo upstream payloads, SQL errors, bucket keys, tokens, or secrets.
    return response({error: error instanceof Failure ? error.message : 'cloud_unavailable'}, error instanceof Failure ? error.status : 503);
  }
}
