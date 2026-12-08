// Optional, native Worker subrouter. It shares the service D1 (`DB`) through its own
// cloud_* tables (migrations 0005 to 0009) and never reads the inference
// tables or the inference key; it shares only NETVIEW_CLIENT_SALT for client keys. It stays off unless CLOUD_ENABLED is exactly "true".
import {clientPrefix} from '../client-prefix.js';

export const LIMITS = Object.freeze({projects: 10, bytes: 100_000_000, projectBytes: 12 * 1024 * 1024, writesPerDay: 30,
  pendingFlows: 1000, pendingPerClient: 30});
const PREFIX = '/api/cloud';
const SESSION = '__Host-netview-cloud';
const OAUTH = '__Host-netview-oauth';
const HOUR = 3600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
// Google codes contain '/' and '.'; GitHub codes are hex. Neither is ever echoed.
const CODE = /^[A-Za-z0-9._~/+-]{1,512}$/;
const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/;
const OAUTH_ROUTE = /^\/api\/cloud\/oauth\/([a-z]{1,20})\/(start|link|callback)$/;
const IDENTITY_ROUTE = /^\/api\/cloud\/identities\/([a-z]{1,20})$/;
// Share links are /<handle>/<slug>. Both are lower-case a-z, 0-9 and inner '-'.
export const HANDLE = /^(?=.{3,30}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
// First path segments the site itself uses, or may use, are never handles.
const RESERVED = new Set(['api', 'assets', 'about', 'docs', 'doc', 'examples', 'samples', 'share', 'shares', 'admin', 'root',
  'netview', 'login', 'logout', 'signin', 'signout', 'settings', 'account', 'accounts', 'help', 'static', 'public', 'favicon',
  'index', 'www', 'null', 'undefined', 'dataset-notices', 'privacy', 'terms', 'about-html', 'self-host', 'github',
  'cdn-cgi']);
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
const redirectUri = (env, name) => `${env.CLOUD_ORIGIN}${PREFIX}/oauth/${name}/callback`;

// Drop control, zero-width and bidi override characters, then bound by code points.
function displayName(value) {
  if (typeof value !== 'string') return '';
  return Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, '').trim())
    .slice(0, 100).join('').trim();
}

// Each provider declares its endpoints, credentials and the only identity fields kept.
// No provider is asked for email, and email is never used as an account key.
const PROVIDERS = Object.freeze({
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    credentials: env => [env.CLOUD_GITHUB_CLIENT_ID, env.CLOUD_GITHUB_CLIENT_SECRET],
    // No scope parameter: the token must carry no granted scope at all.
    authorizeParams: {},
    tokenParams: {},
    acceptToken: token => token.token_type?.toLowerCase() === 'bearer' && typeof token.access_token === 'string' &&
      /^[A-Za-z0-9_]{10,512}$/.test(token.access_token) && token.scope === '',
    async identity(accessToken) {
      const user = await upstream('https://api.github.com/user', {headers: {
        Authorization: `Bearer ${accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'NetView-private-cloud',
        'X-GitHub-Api-Version': '2022-11-28',
      }});
      if (!Number.isSafeInteger(user.id) || user.id < 1 || typeof user.login !== 'string' ||
          !/^[A-Za-z0-9_-]{1,39}$/.test(user.login)) fail(502, 'identity_unavailable');
      return {subject: String(user.id), name: user.login};
    },
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    credentials: env => [env.NETVIEW_GOOGLE_CLIENT_ID, env.NETVIEW_GOOGLE_CLIENT_SECRET],
    authorizeParams: {response_type: 'code', scope: 'openid profile', prompt: 'select_account'},
    tokenParams: {grant_type: 'authorization_code'},
    // Google reports `profile` as its userinfo.profile URL. Any other scope (email included) fails closed.
    acceptToken(token) {
      if (token.token_type?.toLowerCase() !== 'bearer' || typeof token.access_token !== 'string' ||
          !/^[\x21-\x7e]{10,4096}$/.test(token.access_token) || typeof token.scope !== 'string') return false;
      const scopes = token.scope.split(' ').filter(Boolean);
      return scopes.includes('openid') &&
        scopes.every(scope => ['openid', 'profile', 'https://www.googleapis.com/auth/userinfo.profile'].includes(scope));
    },
    async identity(accessToken) {
      const user = await upstream('https://openidconnect.googleapis.com/v1/userinfo', {headers: {
        Authorization: `Bearer ${accessToken}`, Accept: 'application/json',
      }});
      if (typeof user.sub !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(user.sub)) fail(502, 'identity_unavailable');
      return {subject: user.sub, name: displayName(user.name)};
    },
  },
});

/** Providers with a plausible client id and secret, in display order. */
export function cloudProviders(env) {
  return Object.keys(PROVIDERS).filter(name => {
    const [id, secret] = PROVIDERS[name].credentials(env);
    return typeof id === 'string' && CLIENT_ID.test(id) && typeof secret === 'string' && secret.trim().length >= 20;
  });
}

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
      cloudProviders(env).length > 0 &&
      typeof env.DB?.prepare === 'function' && typeof env.DB?.batch === 'function' &&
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
  const session = await env.DB.prepare(`SELECT a.owner, a.deleting, a.handle, s.provider
    FROM cloud_sessions s JOIN cloud_accounts a ON a.owner = s.owner WHERE s.token = ? AND s.expires > ?`)
    .bind(await hash(token), now()).first();
  if (!session) fail(401, 'sign_in_required');
  return session;
}

// For other routes (AI questions): the signed-in, not-deleting account, or null. Never throws;
// a missing cloud configuration or a database error counts as signed out.
export async function signedInAccount(request, env) {
  if (!cloudConfigured(env)) return null;
  try {
    const session = await auth(request, env);
    return session.deleting ? null : session;
  } catch { return null; }
}

async function identitiesOf(env, owner) {
  return (await env.DB.prepare(`SELECT provider, provider_subject, display_name FROM cloud_identities
    WHERE owner = ? ORDER BY provider`).bind(owner).all()).results;
}

async function upstream(url, options, max = 16384) {
  const result = await fetch(url, {...options, redirect: 'manual', signal: AbortSignal.timeout(15000)});
  if (!result.ok) fail(502, 'identity_unavailable');
  try { return JSON.parse(await readText(result, max)); } catch { fail(502, 'identity_unavailable'); }
}

function provider(env, name) {
  if (!Object.hasOwn(PROVIDERS, name) || !cloudProviders(env).includes(name)) fail(404, 'provider_unavailable');
  return PROVIDERS[name];
}

// Pending sign-ins are capped per client so one address cannot fill the global table.
// The key is an HMAC of the IPv4 address or IPv6 /64 under the service salt; no address is stored.
async function flowClient(request, env) {
  const prefix = clientPrefix(request.headers.get('CF-Connecting-IP'));
  if (!prefix) return '';
  if (typeof env.NETVIEW_CLIENT_SALT !== 'string' || env.NETVIEW_CLIENT_SALT.length < 32) fail(503, 'sign_in_unavailable');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.NETVIEW_CLIENT_SALT),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`oauth|${prefix}`));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function start(request, env, name, linkOwner = '') {
  const config = provider(env, name), state = random(), verifier = random(), client = await flowClient(request, env);
  await env.DB.prepare('DELETE FROM cloud_oauth WHERE expires <= ?').bind(now()).run();
  await env.DB.prepare('DELETE FROM cloud_daily_writes WHERE day < ?').bind(new Date().toISOString().slice(0, 10)).run();
  const row = await env.DB.prepare(`INSERT INTO cloud_oauth (state, provider, verifier, expires, client, link_owner)
    SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM cloud_oauth) < ${LIMITS.pendingFlows}
    AND (? = '' OR (SELECT COUNT(*) FROM cloud_oauth WHERE client = ?) < ${LIMITS.pendingPerClient}) RETURNING state`)
    .bind(await hash(state), name, verifier, now() + 300, client, linkOwner, client, client).first();
  if (!row) fail(429, 'sign_in_busy');
  const url = new URL(config.authorize);
  url.search = new URLSearchParams({client_id: config.credentials(env)[0], redirect_uri: redirectUri(env, name),
    ...config.authorizeParams, state, code_challenge: await hash(verifier), code_challenge_method: 'S256'}).toString();
  // The authorization code and temporary token never reach the browser app.
  return response({url: url.href}, 200, {'Set-Cookie': cookie(OAUTH, state, 300)});
}

async function callback(request, env, name) {
  const config = provider(env, name);
  const url = new URL(request.url), state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  const browserState = cookies(request, OAUTH);
  if (url.origin !== env.CLOUD_ORIGIN || !TOKEN.test(state ?? '') || state !== browserState ||
      url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('code').length > 1) fail(400, 'invalid_oauth_state');
  // Consume the flow first, so a denied or failed sign-in can never be replayed.
  const flow = await env.DB.prepare('DELETE FROM cloud_oauth WHERE state = ? AND provider = ? AND expires > ? RETURNING verifier, link_owner')
    .bind(await hash(state), name, now()).first();
  if (!flow) fail(400, 'invalid_oauth_state');
  if (url.searchParams.has('error')) fail(400, 'oauth_denied');
  if (!code || !CODE.test(code)) fail(400, 'invalid_oauth_state');
  const [clientId, clientSecret] = config.credentials(env);
  const token = await upstream(config.token, {
    method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json'},
    body: new URLSearchParams({client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri(env, name),
      code, code_verifier: flow.verifier, ...config.tokenParams}),
  });
  if (token.error || !config.acceptToken(token)) fail(502, 'identity_unavailable');
  const identity = await config.identity(token.access_token);
  if (flow.link_owner) return link(request, env, name, identity, flow.link_owner);
  const owner = crypto.randomUUID(), session = random(), digest = await hash(session), timestamp = now();
  const account = '(SELECT owner FROM cloud_identities WHERE provider = ? AND provider_subject = ?)';
  // One transactional batch: create an account only for an unknown identity, refresh the
  // identity's display name, prune expired and surplus sessions, then add this session.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO cloud_accounts (owner) SELECT ? WHERE NOT EXISTS
      (SELECT 1 FROM cloud_identities WHERE provider = ? AND provider_subject = ?)`).bind(owner, name, identity.subject),
    env.DB.prepare(`INSERT INTO cloud_identities (provider, provider_subject, owner, display_name, linked) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(provider, provider_subject) DO UPDATE SET display_name = excluded.display_name`)
      .bind(name, identity.subject, owner, identity.name, timestamp),
    env.DB.prepare('DELETE FROM cloud_sessions WHERE expires <= ?').bind(timestamp),
    env.DB.prepare(`DELETE FROM cloud_sessions WHERE owner = ${account} AND token NOT IN
      (SELECT token FROM cloud_sessions WHERE owner = ${account} ORDER BY expires DESC, token LIMIT 4)`)
      .bind(name, identity.subject, name, identity.subject),
    env.DB.prepare(`INSERT INTO cloud_sessions (token, owner, provider, expires) SELECT ?, owner, ?, ? FROM cloud_identities
      WHERE provider = ? AND provider_subject = ?`).bind(digest, name, timestamp + HOUR, name, identity.subject),
  ]);
  return page(env, 200, 'ok', [cookie(SESSION, session, HOUR), cookie(OAUTH, '', 0)]);
}

// Adds a provider identity to the account that started the link flow. The browser must
// still hold a live session of that same account, so a flow cannot be finished elsewhere.
async function link(request, env, name, identity, owner) {
  const token = cookies(request, SESSION);
  const session = TOKEN.test(token) && await env.DB.prepare(`SELECT a.owner FROM cloud_sessions s JOIN cloud_accounts a
    ON a.owner = s.owner WHERE s.token = ? AND s.expires > ? AND a.deleting = 0`).bind(await hash(token), now()).first();
  if (!session || session.owner !== owner) fail(401, 'sign_in_required');
  const added = await env.DB.prepare(`INSERT INTO cloud_identities (provider, provider_subject, owner, display_name, linked)
    SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM cloud_identities WHERE owner = ? AND provider = ?)
    ON CONFLICT(provider, provider_subject) DO NOTHING RETURNING owner`)
    .bind(name, identity.subject, owner, identity.name, now(), owner, name).first();
  if (added) {
    // A new identity starts the day at the account's highest count, so linking and then
    // unlinking the old identity does not reset the day's write budget.
    const day = new Date().toISOString().slice(0, 10);
    const others = await identitiesOf(env, owner);
    let used = 0;
    for (const item of others) {
      if (item.provider === name) continue;
      const row = await env.DB.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ? AND day = ?')
        .bind(await hash(`${day}:${item.provider}:${item.provider_subject}`), day).first();
      used = Math.max(used, row?.writes ?? 0);
    }
    if (used > 0) await env.DB.prepare(`INSERT INTO cloud_daily_writes (identity, day, writes) VALUES (?, ?, ?)
      ON CONFLICT(identity) DO UPDATE SET writes = MAX(writes, excluded.writes)`)
      .bind(await hash(`${day}:${name}:${identity.subject}`), day, used).run();
  }
  if (!added) {
    const holder = await env.DB.prepare('SELECT owner FROM cloud_identities WHERE provider = ? AND provider_subject = ?')
      .bind(name, identity.subject).first();
    if (holder?.owner !== owner) fail(409, holder ? 'identity_in_use' : 'provider_already_linked');
    await env.DB.prepare('UPDATE cloud_identities SET display_name = ? WHERE provider = ? AND provider_subject = ?')
      .bind(identity.name, name, identity.subject).run();
  }
  return page(env, 200, 'linked', [cookie(OAUTH, '', 0)]);
}

// Removes one sign-in method. The last identity stays: deleting the account is the way out.
async function unlink(request, env, account, name) {
  if (!Object.hasOwn(PROVIDERS, name)) fail(404, 'identity_not_found');
  const owner = account.owner;
  const removed = await env.DB.prepare(`DELETE FROM cloud_identities WHERE owner = ? AND provider = ?
    AND (SELECT COUNT(*) FROM cloud_identities WHERE owner = ?) > 1
    AND EXISTS (SELECT 1 FROM cloud_accounts WHERE owner = ? AND deleting = 0) RETURNING provider`)
    .bind(owner, name, owner, owner).first();
  if (removed) {
    // Sessions opened through the removed identity end; the current one stays, re-tagged
    // to a remaining identity, so unlinking a lost provider also locks it out.
    const current = await hash(cookies(request, SESSION));
    await env.DB.batch([
      env.DB.prepare('DELETE FROM cloud_sessions WHERE owner = ? AND provider = ? AND token != ?').bind(owner, name, current),
      env.DB.prepare(`UPDATE cloud_sessions SET provider = (SELECT provider FROM cloud_identities WHERE owner = ? ORDER BY provider LIMIT 1)
        WHERE token = ? AND owner = ? AND provider = ?`).bind(owner, current, owner, name),
    ]);
    return response({unlinked: name});
  }
  const held = await env.DB.prepare('SELECT 1 AS found FROM cloud_identities WHERE owner = ? AND provider = ?').bind(owner, name).first();
  if (!held) fail(404, 'identity_not_found');
  fail(409, account.deleting ? 'account_deleting' : 'last_identity');
}

// The popup's landing page. It tells only its opener on this exact origin that the flow
// ended; the opener refetches state and never trusts account data from a message.
function page(env, status, result, setCookies = []) {
  if (!/^[a-z_]{1,40}$/.test(result)) result = 'cloud_unavailable';
  const nonce = random(), ok = result === 'ok' || result === 'linked';
  const headers = new Headers({'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, private',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`});
  for (const value of setCookies) headers.append('Set-Cookie', value);
  // CLOUD_ORIGIN is parsed configuration, not URL/user content; escape HTML anyway.
  const origin = JSON.stringify(env.CLOUD_ORIGIN).replaceAll('<', '\\u003c');
  const text = result === 'ok' ? '로그인했습니다. 이 창은 닫아도 됩니다.' : result === 'linked' ? '계정을 연결했습니다. 이 창은 닫아도 됩니다.' :
    result === 'identity_in_use' ? '이 계정은 이미 다른 NetView 계정에 연결되어 있습니다. 이 창을 닫아 주세요.' :
    '로그인하지 못했습니다. 이 창을 닫고 다시 시도해 주세요.';
  // `result` is one of this module's fixed error codes, never request or provider text.
  return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>NetView 로그인</title><p data-result="${result}">${text}</p><script nonce="${nonce}">if(window.opener){window.opener.postMessage({type:'netview-cloud-auth',ok:${ok},result:'${result}'},${origin});window.close()}</script></html>`, {status, headers});
}

// A lock older than this is taken over. Every locked step is a few D1 queries and at most
// one R2 put of a 12 MB body, which take seconds; fifteen minutes is far beyond that, so a
// live holder is not overlapped in practice, while a Worker that died mid-save, or a lost
// final unlock, frees the account by itself. The token is "<unix seconds>:<uuid>" in the
// existing TEXT column, so no migration is needed.
export const LOCK_SECONDS = 15 * 60;

async function mutate(env, account, write, action, deleting = false) {
  const owner = account.owner, mutation = `${now()}:${crypto.randomUUID()}`, day = new Date().toISOString().slice(0, 10);
  const row = await env.DB.prepare(`UPDATE cloud_accounts SET mutation = ?
    WHERE owner = ? ${deleting ? '' : 'AND deleting = 0'} AND (mutation IS NULL OR (instr(mutation, ':') > 0
      AND CAST(substr(mutation, 1, instr(mutation, ':') - 1) AS INTEGER) < ?))
    RETURNING owner`).bind(mutation, owner, now() - LOCK_SECONDS).first();
  if (!row) {
    // A lock written before locks carried a time gets one now, so it expires like any other.
    await env.DB.prepare("UPDATE cloud_accounts SET mutation = ? || ':' || mutation WHERE owner = ? AND instr(mutation, ':') = 0")
      .bind(String(now()), owner).run();
    fail(409, 'account_busy_or_write_limit');
  }
  try {
    if (write) {
      await env.DB.prepare('DELETE FROM cloud_daily_writes WHERE day < ?').bind(day).run();
      // Counted on every linked identity, not the owner id, so neither deleting the account
      // nor unlinking an identity resets the day's budget.
      const linked = await identitiesOf(env, owner);
      if (!linked.length) fail(409, 'account_busy_or_write_limit');
      for (const identity of linked) {
        const budget = await env.DB.prepare(`INSERT INTO cloud_daily_writes (identity, day, writes) VALUES (?, ?, 1)
          ON CONFLICT(identity) DO UPDATE SET writes = writes + 1 WHERE writes < 30 RETURNING writes`)
          .bind(await hash(`${day}:${identity.provider}:${identity.provider_subject}`), day).first();
        if (!budget) fail(409, 'account_busy_or_write_limit');
      }
    }
    return await action();
  }
  finally {
    // Only this holder's token is cleared; a lock taken over after LOCK_SECONDS stays with its new holder.
    await env.DB.prepare('UPDATE cloud_accounts SET mutation = NULL WHERE owner = ? AND mutation = ?')
      .bind(owner, mutation).run();
  }
}

// Every private object of one owner, listed under its own prefix (never the whole bucket).
async function ownerKeys(env, owner) {
  if (typeof env.CLOUD_BUCKET.list !== 'function') return [];
  const keys = [];
  let cursor;
  do {
    const page = await env.CLOUD_BUCKET.list({prefix: `private/${owner}/`, ...(cursor ? {cursor} : {})});
    for (const object of page.objects) keys.push(object.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

async function projects(request, env, account, id) {
  const db = env.DB, owner = account.owner;
  if (account.deleting) fail(409, 'account_deleting');
  if (id && !UUID.test(id)) fail(404, 'project_not_found');
  if (!id && request.method === 'GET') {
    const rows = await db.prepare(`SELECT p.id, p.name, p.bytes, p.state, p.created, s.slug AS share FROM cloud_projects p
      LEFT JOIN cloud_shares s ON s.project = p.id WHERE p.owner = ? ORDER BY p.created DESC, p.id`).bind(owner).all();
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
    return mutate(env, account, true, async () => {
      const project = crypto.randomUUID(), timestamp = now();
      const reserved = await db.prepare(`INSERT INTO cloud_projects (id, owner, name, bytes, state, created)
        SELECT ?, ?, ?, ?, 'pending', ? WHERE
        (SELECT COUNT(*) FROM cloud_projects WHERE owner = ?) < ${LIMITS.projects} AND
        (SELECT COALESCE(SUM(bytes), 0) FROM cloud_projects WHERE owner = ?) + ? <= ${LIMITS.bytes} RETURNING id`)
        .bind(project, owner, input.name.trim(), size, timestamp, owner, owner, size).first();
      if (!reserved) fail(409, 'storage_quota');
      let object;
      try { object = await env.CLOUD_BUCKET.put(keyFor(owner, project), source, {httpMetadata: {contentType: 'application/json'}}); }
      catch (error) {
        // An ambiguous put may still land. The row stays 'pending' (never 'ready'), so removing
        // the key cannot break a saved project; account deletion also sweeps the owner's prefix.
        try { await env.CLOUD_BUCKET.delete(keyFor(owner, project)); } catch { /* the pending row keeps it in reach */ }
        throw error;
      }
      if (!object || object.key !== keyFor(owner, project) || object.size !== size) fail(503, 'storage_unavailable');
      const committed = await db.prepare("UPDATE cloud_projects SET state = 'ready' WHERE id = ? AND owner = ? AND state = 'pending' RETURNING id")
        .bind(project, owner).first();
      if (!committed) {
        // With the row gone (the account was deleted meanwhile) nothing else would remove the object.
        const still = await db.prepare('SELECT 1 AS found FROM cloud_projects WHERE id = ?').bind(project).first();
        if (!still) await env.CLOUD_BUCKET.delete(keyFor(owner, project));
        fail(503, 'storage_unavailable');
      }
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
    return mutate(env, account, false, async () => {
      // The share goes first: a deleted project must never stay reachable by its link. The row
      // drops back to 'pending' with it, so if the object goes but the row delete fails, the
      // project shows as incomplete (not loadable or shareable) and the delete can be retried.
      await db.batch([db.prepare('DELETE FROM cloud_shares WHERE project = ? AND owner = ?').bind(id, owner),
        db.prepare("UPDATE cloud_projects SET state = 'pending' WHERE id = ? AND owner = ?").bind(id, owner)]);
      await env.CLOUD_BUCKET.delete(keyFor(owner, id));
      await db.prepare('DELETE FROM cloud_projects WHERE id = ? AND owner = ?').bind(id, owner).run();
      return response({deleted: true});
    });
  }
  fail(405, 'method_not_allowed');
}

async function setHandle(request, env, account) {
  if (account.deleting) fail(409, 'account_deleting');
  const input = await jsonBody(request, 1024);
  const handle = typeof input?.handle === 'string' ? input.handle.trim() : '';
  if (!input || typeof input !== 'object' || Object.keys(input).join() !== 'handle' || !HANDLE.test(handle)) fail(400, 'invalid_handle');
  if (RESERVED.has(handle)) fail(409, 'handle_taken');
  const db = env.DB, owner = account.owner;
  return mutate(env, account, true, async () => {
    // One transaction: take the new handle only if no other account holds it now or ever
    // gave it up, and retire the old one so nobody else can claim its links later.
    const previous = (await db.prepare('SELECT handle FROM cloud_accounts WHERE owner = ?').bind(owner).first())?.handle ?? null;
    if (previous === handle) return response({handle});
    await db.batch([
      db.prepare(`UPDATE cloud_accounts SET handle = ? WHERE owner = ?
        AND NOT EXISTS (SELECT 1 FROM cloud_accounts WHERE handle = ? AND owner != ?)
        AND NOT EXISTS (SELECT 1 FROM cloud_retired_handles WHERE handle = ? AND (owner IS NULL OR owner != ?))`)
        .bind(handle, owner, handle, owner, handle, owner),
      db.prepare(`INSERT INTO cloud_retired_handles (handle, owner, retired)
        SELECT ?, ?, ? WHERE ? IS NOT NULL AND EXISTS (SELECT 1 FROM cloud_accounts WHERE owner = ? AND handle = ?)
        ON CONFLICT(handle) DO NOTHING`).bind(previous, owner, now(), previous, owner, handle),
      db.prepare(`DELETE FROM cloud_retired_handles WHERE handle = ? AND owner = ?
        AND EXISTS (SELECT 1 FROM cloud_accounts WHERE owner = ? AND handle = ?)`).bind(handle, owner, owner, handle),
    ]);
    const row = await db.prepare('SELECT handle FROM cloud_accounts WHERE owner = ?').bind(owner).first();
    if (row?.handle !== handle) fail(409, 'handle_taken');
    return response({handle});
  });
}

// Shares a saved project at /<handle>/<slug>, or changes its slug. Without a slug the link
// gets 10 random characters. Anyone with the link can open the project read-only.
async function share(request, env, account, id) {
  const db = env.DB, owner = account.owner;
  if (account.deleting) fail(409, 'account_deleting');
  if (!UUID.test(id)) fail(404, 'project_not_found');
  if (request.method === 'DELETE') {
    return mutate(env, account, false, async () => {
      await db.prepare('DELETE FROM cloud_shares WHERE project = ? AND owner = ?').bind(id, owner).run();
      return response({unshared: true});
    });
  }
  if (request.method !== 'PUT') fail(405, 'method_not_allowed');
  const input = await jsonBody(request, 1024);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'slug') ||
      (input.slug !== undefined && input.slug !== null && typeof input.slug !== 'string')) fail(400, 'invalid_slug');
  const wanted = (input.slug ?? '').trim();
  const slug = wanted || [...crypto.getRandomValues(new Uint8Array(10))].map(byte => '0123456789abcdefghijklmnopqrstuvwxyz'[byte % 36]).join('');
  if (!SLUG.test(slug)) fail(400, 'invalid_slug');
  if (!account.handle) fail(409, 'handle_required');
  return mutate(env, account, true, async () => {
    const project = await db.prepare("SELECT id FROM cloud_projects WHERE id = ? AND owner = ? AND state = 'ready'").bind(id, owner).first();
    if (!project) fail(404, 'project_not_found');
    const taken = await db.prepare('SELECT 1 AS found FROM cloud_shares WHERE owner = ? AND slug = ? AND project != ?').bind(owner, slug, id).first();
    if (taken) fail(409, 'slug_taken');
    await db.prepare(`INSERT INTO cloud_shares (project, owner, slug, created) VALUES (?, ?, ?, ?)
      ON CONFLICT(project) DO UPDATE SET slug = excluded.slug`).bind(id, owner, slug, now()).run();
    return response({share: {slug, handle: account.handle}});
  });
}

// Public, read-only. Answers only for a live share of a ready project of a live account.
export async function handleShare(request, env, handle, slug) {
  const headers = {'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff'};
  if (!cloudConfigured(env)) return response({error: 'not_found'}, 404, headers);
  if (!['GET', 'HEAD'].includes(request.method)) return response({error: 'method_not_allowed'}, 405, {...headers, Allow: 'GET, HEAD'});
  if (!HANDLE.test(handle) || !SLUG.test(slug)) return response({error: 'share_not_found'}, 404, headers);
  // Each open reads D1 and streams the project from R2, so one client gets a bounded rate.
  // SHARE_LIMIT is a Workers rate-limit binding; a self-hosted copy without it is unlimited.
  if (env.SHARE_LIMIT) {
    // Per network (IPv6 /64, like the sign-in limit) and per link, so one class opening a
    // teacher's link does not use up the budget for every other link.
    const address = request.headers.get('CF-Connecting-IP') || 'unknown';
    const client = clientPrefix(address) || address;
    const {success} = await env.SHARE_LIMIT.limit({key: `${client}|${handle}/${slug}`}).catch(() => ({success: true}));
    if (!success) return response({error: 'rate_limited'}, 429, {...headers, 'Retry-After': '60'});
  }
  try {
    const row = await env.DB.prepare(`SELECT p.id, p.owner, p.bytes, p.name FROM cloud_shares s
      JOIN cloud_accounts a ON a.owner = s.owner JOIN cloud_projects p ON p.id = s.project AND p.owner = s.owner
      WHERE a.handle = ? AND s.slug = ? AND a.deleting = 0 AND p.state = 'ready'`).bind(handle, slug).first();
    if (!row) return response({error: 'share_not_found'}, 404, headers);
    const object = await env.CLOUD_BUCKET.get(keyFor(row.owner, row.id));
    if (!object || object.size !== row.bytes) return response({error: 'storage_unavailable'}, 503, headers);
    return new Response(request.method === 'HEAD' ? null : object.body, {headers: {...headers,
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(row.bytes),
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-NetView-Name': encodeURIComponent(row.name)}});
  } catch {
    return response({error: 'cloud_unavailable'}, 503, headers);
  }
}

async function deleteAccount(env, account) {
  const owner = account.owner;
  return mutate(env, account, false, async () => {
    // Deleting closes every share link at once, before any object is removed.
    // Its handle, and any it gave up before, stay retired for good.
    await env.DB.batch([env.DB.prepare('UPDATE cloud_accounts SET deleting = 1 WHERE owner = ?').bind(owner),
      env.DB.prepare('DELETE FROM cloud_shares WHERE owner = ?').bind(owner),
      env.DB.prepare(`INSERT INTO cloud_retired_handles (handle, owner, retired)
        SELECT handle, NULL, ? FROM cloud_accounts WHERE owner = ? AND handle IS NOT NULL
        ON CONFLICT(handle) DO UPDATE SET owner = NULL`).bind(now(), owner),
      env.DB.prepare('UPDATE cloud_retired_handles SET owner = NULL WHERE owner = ?').bind(owner)]);
    const rows = await env.DB.prepare('SELECT id FROM cloud_projects WHERE owner = ?').bind(owner).all();
    // Keep *all* metadata until every private deletion succeeds, so a partial
    // failure can be retried. Never use bucket-wide list/delete or client keys: the
    // listing covers only this owner's prefix and also finds objects of ambiguous puts.
    const keys = new Set([...rows.results.map(row => keyFor(owner, row.id)), ...await ownerKeys(env, owner)]);
    for (const key of keys) await env.CLOUD_BUCKET.delete(key);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM cloud_projects WHERE owner = ?').bind(owner),
      env.DB.prepare('DELETE FROM cloud_sessions WHERE owner = ?').bind(owner),
      env.DB.prepare('DELETE FROM cloud_identities WHERE owner = ?').bind(owner),
      env.DB.prepare('DELETE FROM cloud_accounts WHERE owner = ?').bind(owner),
    ]);
    return response({deleted: true}, 200, {'Set-Cookie': cookie(SESSION, '', 0)});
  }, true);
}

export async function handleCloud(request, env) {
  const path = new URL(request.url).pathname;
  if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) return response({error: 'not_found'}, 404);
  if (!cloudConfigured(env)) return response({enabled: false, error: 'cloud_disabled'}, path === `${PREFIX}/status` && request.method === 'GET' ? 200 : 503);
  const oauth = path.match(OAUTH_ROUTE);
  if (oauth?.[2] === 'callback' && request.method === 'GET') {
    // Top-level provider redirect: cross-site by design, bound by the state cookie and PKCE.
    try { return await callback(request, env, oauth[1]); }
    catch (error) {
      return error instanceof Failure ? page(env, error.status, error.message) : page(env, 503, 'cloud_unavailable');
    }
  }
  try {
    sameOrigin(request, env, !['GET', 'HEAD'].includes(request.method));
    if (oauth?.[2] === 'start' && request.method === 'POST') return await start(request, env, oauth[1]);
    const providers = cloudProviders(env);
    let account;
    try { account = await auth(request, env); }
    catch (error) {
      if (path === `${PREFIX}/status` && request.method === 'GET' && error.status === 401) return response({enabled: true, providers, account: null, limits: LIMITS});
      throw error;
    }
    if (oauth?.[2] === 'link' && request.method === 'POST') {
      if (account.deleting) fail(409, 'account_deleting');
      provider(env, oauth[1]);
      if ((await identitiesOf(env, account.owner)).some(item => item.provider === oauth[1])) fail(409, 'provider_already_linked');
      return await start(request, env, oauth[1], account.owner);
    }
    if (path === `${PREFIX}/status` && request.method === 'GET') {
      const linked = await identitiesOf(env, account.owner);
      const current = linked.find(item => item.provider === account.provider) ?? linked[0];
      return response({enabled: true, providers, account: {provider: current?.provider ?? account.provider, name: current?.display_name ?? '', handle: account.handle ?? null,
        deleting: Boolean(account.deleting), identities: linked.map(item => ({provider: item.provider, name: item.display_name}))},
        limits: LIMITS});
    }
    const identityRoute = path.match(IDENTITY_ROUTE);
    if (identityRoute && request.method === 'DELETE') return await unlink(request, env, account, identityRoute[1]);
    if (path === `${PREFIX}/logout` && request.method === 'POST') {
      await env.DB.prepare('DELETE FROM cloud_sessions WHERE token = ?').bind(await hash(cookies(request, SESSION))).run();
      return response({signedOut: true}, 200, {'Set-Cookie': cookie(SESSION, '', 0)});
    }
    if (path === `${PREFIX}/account` && request.method === 'DELETE') return await deleteAccount(env, account);
    if (path === `${PREFIX}/handle` && request.method === 'PUT') return await setHandle(request, env, account);
    const shareRoute = path.match(/^\/api\/cloud\/projects\/([^/]+)\/share$/);
    if (shareRoute) return await share(request, env, account, shareRoute[1]);
    const match = path.match(/^\/api\/cloud\/projects(?:\/([^/]+))?$/);
    if (match) return await projects(request, env, account, match[1]);
    return response({error: 'not_found'}, 404);
  } catch (error) {
    // Never echo upstream payloads, SQL errors, bucket keys, tokens, or secrets.
    return response({error: error instanceof Failure ? error.message : 'cloud_unavailable'}, error instanceof Failure ? error.status : 503);
  }
}
