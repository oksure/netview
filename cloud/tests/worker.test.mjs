import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {cloudConfigured, handleCloud, LIMITS} from '../worker.js';

const schema = await readFile(new URL('../migrations/0001_private_cloud.sql', import.meta.url), 'utf8');
const ORIGIN = 'https://example.invalid';
const SESSION = '__Host-netview-cloud';
const OAUTH = '__Host-netview-oauth';
const timestamp = () => Math.floor(Date.now() / 1000);
const digest = async value => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))).toString('base64url');
const snapshot = {format: 'netview-session', version: 1,
  graph: {name: 'Private', directed: false, nodes: [{id: 'a', label: 'Private A', type: '', attrs: {}}], edges: []},
  view: {path: ['a'], scope: 'all', mode: 'force', frozen: false, labels: true, expanded: [], answers: [], layout: null}};

async function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(schema);
  t.after(() => db.close());
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected external request'); });
  const objects = new Map(), calls = [];
  let intercept;
  const binding = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() { intercept?.(sql); return db.prepare(sql).get(...values) ?? null; },
        async all() { intercept?.(sql); return {success: true, results: db.prepare(sql).all(...values)}; },
        async run() { intercept?.(sql); return {success: true, meta: {changes: Number(db.prepare(sql).run(...values).changes)}}; },
      };
    },
    async batch(statements) {
      db.exec('BEGIN');
      try { const results = []; for (const statement of statements) results.push(await statement.run()); db.exec('COMMIT'); return results; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  };
  const env = {CLOUD_ENABLED: 'true', CLOUD_ORIGIN: ORIGIN, CLOUD_GITHUB_CLIENT_ID: 'test-client',
    CLOUD_GITHUB_CLIENT_SECRET: 'offline-fake-client-secret', CLOUD_DB: binding, CLOUD_BUCKET: {
      async put(key, body) { calls.push(['put', key]); objects.set(key, body); return {key, size: Buffer.byteLength(body)}; },
      async get(key) { calls.push(['get', key]); const body = objects.get(key); return body === undefined ? null : {
        size: Buffer.byteLength(body), body: new Response(body).body,
      }; },
      async delete(key) { calls.push(['delete', key]); objects.delete(key); },
    }};
  const tokens = {alice: 'A'.repeat(43), bob: 'B'.repeat(43)};
  for (const [index, login] of ['alice', 'bob'].entries()) {
    const owner = String(index + 1);
    db.prepare('INSERT INTO cloud_accounts (owner, login) VALUES (?, ?)').run(owner, login);
    db.prepare('INSERT INTO cloud_sessions VALUES (?, ?, ?)').run(await digest(tokens[login]), owner, timestamp() + 3600);
  }
  function request(path, {method = 'GET', user = 'alice', body, headers = {}, raw} = {}) {
    return new Request(`${ORIGIN}/api/cloud${path}`, {method, headers: {
      Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: user ? `${SESSION}=${tokens[user]}` : '',
      ...(body !== undefined ? {'Content-Type': 'application/json'} : {}), ...headers,
    }, ...(body !== undefined ? {body: JSON.stringify(body)} : raw !== undefined ? {body: raw} : {})});
  }
  const call = (path, options) => handleCloud(request(path, options), env);
  const save = (user = 'alice', name = 'Private') => call('/projects', {method: 'POST', user, body: {name, snapshot}});
  return {db, env, objects, calls, tokens, request, call, save, intercept: fn => { intercept = fn; }};
}

async function expect(result, status, error) {
  assert.equal(result.status, status);
  assert.match(result.headers.get('Cache-Control'), /no-store/);
  const body = await result.json();
  if (error) assert.equal(body.error, error);
  return body;
}

test('explicit enable, dedicated bindings, HTTPS origin and credentials are all required', async t => {
  const {env, request, calls} = await setup(t);
  assert.equal(cloudConfigured(env), true);
  for (const [key, value] of [['CLOUD_ENABLED', undefined], ['CLOUD_ENABLED', true], ['CLOUD_ORIGIN', 'http://example.invalid'],
    ['CLOUD_ORIGIN', `${ORIGIN}/`], ['CLOUD_ORIGIN', `${ORIGIN}/evil`], ['CLOUD_GITHUB_CLIENT_SECRET', ''],
    ['CLOUD_GITHUB_CLIENT_ID', ''], ['CLOUD_DB', undefined], ['CLOUD_BUCKET', undefined]]) {
    const missing = {...env, [key]: value};
    assert.equal(cloudConfigured(missing), false, key);
    assert.equal((await expect(await handleCloud(request('/status'), missing), 200)).enabled, false);
    await expect(await handleCloud(request('/projects', {method: 'POST', body: {}}), missing), 503, 'cloud_disabled');
  }
  assert.equal(calls.length, 0);
  await expect(await handleCloud(new Request(`${ORIGIN}/not-cloud`), env), 404, 'not_found');
});

test('authenticated same-origin owner checks apply to every private read/write', async t => {
  const {call, save, env, request, calls} = await setup(t);
  const {project} = await expect(await save(), 201);
  const before = calls.length;
  for (const [path, method] of [['/projects', 'GET'], [`/projects/${project.id}`, 'GET'], [`/projects/${project.id}`, 'DELETE'],
    ['/projects', 'POST'], ['/account', 'DELETE'], ['/logout', 'POST'], ['/oauth/start', 'POST']]) {
    await expect(await call(path, {method, headers: {Origin: 'https://attacker.invalid'}}), 403, 'same_origin_required');
    await expect(await call(path, {method, headers: {'Sec-Fetch-Site': 'cross-site'}}), 403, 'same_origin_required');
    if (method !== 'GET') await expect(await call(path, {method, headers: {Origin: ''}}), 403, 'same_origin_required');
    if (path !== '/oauth/start') await expect(await call(path, {method, user: null}), 401, 'sign_in_required');
  }
  await expect(await handleCloud(new Request('https://wrong.invalid/api/cloud/status'), env), 403);
  await expect(await call('/status', {headers: {Cookie: `${SESSION}=${'A'.repeat(43)}; ${SESSION}=${'A'.repeat(43)}`}}), 200);
  assert.equal((await (await call('/status', {user: null})).json()).account, null);
  assert.equal(calls.length, before);
  assert.equal(new URL(request('/status').url).origin, ORIGIN);
});

test('private list/load/delete never accept a client owner, object key, or public URL', async t => {
  const {call, save, objects, calls} = await setup(t);
  const a = (await expect(await save(), 201)).project;
  const b = (await expect(await save('bob', 'Other private'), 201)).project;
  const alice = await expect(await call('/projects'), 200);
  assert.deepEqual(alice.projects.map(row => row.id), [a.id]);
  assert.doesNotMatch(JSON.stringify(alice), /private\/|https?:|owner|secret/);
  const loaded = await call(`/projects/${a.id}`);
  assert.equal(loaded.status, 200);
  assert.match(loaded.headers.get('Content-Disposition'), /attachment/);
  assert.deepEqual(await loaded.json(), snapshot);
  const before = calls.length;
  for (const method of ['GET', 'DELETE']) await expect(await call(`/projects/${b.id}`, {method}), 404, 'project_not_found');
  await expect(await call('/projects/private%2F2%2Fkey'), 404);
  await expect(await call('/projects', {method: 'POST', body: {name: 'x', snapshot, owner: '2'}}), 400);
  assert.equal(calls.length, before, 'no R2 operation for another owner');
  await expect(await call(`/projects/${a.id}`, {method: 'DELETE'}), 200);
  assert.equal(objects.has(`private/1/${a.id}.json`), false);
  assert.equal(objects.has(`private/2/${b.id}.json`), true);
});

test('three-project quota is atomic, immutable, and counts incomplete uploads', async t => {
  const {save, call, db, env} = await setup(t);
  for (let index = 0; index < 3; index++) await expect(await save(), 201);
  await expect(await save(), 409, 'storage_quota');
  const rows = db.prepare('SELECT * FROM cloud_projects WHERE owner = ?').all('1');
  assert.equal(rows.length, 3);
  assert.ok(rows.reduce((sum, row) => sum + row.bytes, 0) <= LIMITS.bytes);
  assert.throws(() => db.prepare('INSERT INTO cloud_projects VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), '1', 'overflow', 1, 'pending', timestamp()), /cloud_quota/);
  assert.throws(() => db.prepare('UPDATE cloud_projects SET owner = ? WHERE id = ?').run('2', rows[0].id), /cloud_immutable/);
  assert.throws(() => db.prepare('INSERT INTO cloud_projects VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), '2', 'large', LIMITS.projectBytes + 1, 'pending', timestamp()));
  await expect(await call(`/projects/${rows[0].id}`, {method: 'PUT'}), 405);
  await expect(await call(`/projects/${rows[0].id}`, {method: 'DELETE'}), 200);
  env.CLOUD_BUCKET.put = async () => { throw new Error('offline fail'); };
  await expect(await save(), 503);
  await expect(await save(), 409, 'storage_quota');
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_projects WHERE owner = '1'").get().total, 3);
});

test('daily write reservations include failed uploads and survive project/account deletion and recreation', async t => {
  const {db, env, save, call} = await setup(t);
  const day = new Date().toISOString().slice(0, 10);
  const identity = await digest(`${day}:1`);
  db.prepare('INSERT INTO cloud_daily_writes VALUES (?, ?, ?)').run(identity, day, 29);
  env.CLOUD_BUCKET.put = async () => { throw new Error('ambiguous write'); };
  await expect(await save(), 503);
  const row = db.prepare('SELECT * FROM cloud_projects').get();
  assert.equal(row.state, 'pending');
  await expect(await call(`/projects/${row.id}`, {method: 'DELETE'}), 200);
  await expect(await save(), 409, 'account_busy_or_write_limit');
  assert.equal(db.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ?').get(identity).writes, 30);
  await expect(await call('/account', {method: 'DELETE'}), 200);
  db.prepare('INSERT INTO cloud_accounts (owner, login) VALUES (?, ?)').run('1', 'alice');
  db.prepare('INSERT INTO cloud_sessions VALUES (?, ?, ?)').run(await digest('A'.repeat(43)), '1', timestamp() + 3600);
  await expect(await save(), 409, 'account_busy_or_write_limit');
  db.prepare('DELETE FROM cloud_daily_writes WHERE identity = ?').run(identity);
  db.prepare('INSERT INTO cloud_daily_writes VALUES (?, ?, ?)').run('old-day-identity', '2000-01-01', 30);
  await expect(await save(), 503);
  assert.equal(db.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ?').get(identity).writes, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_daily_writes WHERE day = '2000-01-01'").get().total, 0);
});

test('ambiguous R2 put and D1 commit failures retain metadata and quota for private cleanup', async t => {
  const fixture = await setup(t), {env, db, call, save, objects} = fixture;
  const put = env.CLOUD_BUCKET.put;
  env.CLOUD_BUCKET.put = async (...args) => { await put(...args); throw new Error('contains secret do not echo'); };
  const failed = await expect(await save(), 503, 'cloud_unavailable');
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
  const first = db.prepare('SELECT * FROM cloud_projects').get();
  assert.equal(first.state, 'pending');
  assert.equal(objects.size, 1);
  await expect(await call(`/projects/${first.id}`), 409, 'project_incomplete');
  env.CLOUD_BUCKET.delete = async () => { throw new Error('delete failed'); };
  await expect(await call(`/projects/${first.id}`, {method: 'DELETE'}), 503);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_projects').get().total, 1);
  env.CLOUD_BUCKET.delete = async key => objects.delete(key);
  await expect(await call(`/projects/${first.id}`, {method: 'DELETE'}), 200);
  assert.equal(objects.size, 0);
  env.CLOUD_BUCKET.put = put;
  fixture.intercept(sql => { if (sql.startsWith("UPDATE cloud_projects SET state = 'ready'")) throw new Error('commit failed'); });
  await expect(await save(), 503);
  fixture.intercept(undefined);
  const second = db.prepare('SELECT * FROM cloud_projects').get();
  assert.equal(second.state, 'pending');
  assert.equal(objects.size, 1);
  await expect(await call(`/projects/${second.id}`, {method: 'DELETE'}), 200);
  assert.equal(objects.size, 0);
});

test('mutations serialize slow upload against save, project delete, and account delete', async t => {
  const {env, save, call, db} = await setup(t);
  const existing = (await expect(await save(), 201)).project;
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const entered = new Promise(resolve => { started = resolve; });
  const put = env.CLOUD_BUCKET.put;
  env.CLOUD_BUCKET.put = async (...args) => { started(); await gate; return put(...args); };
  const pending = save();
  await entered;
  for (const [path, method] of [['/account', 'DELETE'], [`/projects/${existing.id}`, 'DELETE'], ['/projects', 'POST']]) {
    await expect(await call(path, {method, ...(method === 'POST' ? {body: {name: 'race', snapshot}} : {})}), 409, 'account_busy_or_write_limit');
  }
  release();
  await expect(await pending, 201);
  assert.equal(db.prepare("SELECT mutation FROM cloud_accounts WHERE owner = '1'").get().mutation, null);
  db.prepare("UPDATE cloud_accounts SET mutation = 'interrupted' WHERE owner = '1'").run();
  await expect(await call('/account', {method: 'DELETE'}), 409);
  assert.equal(db.prepare("SELECT mutation FROM cloud_accounts WHERE owner = '1'").get().mutation, 'interrupted', 'never auto-expire interrupted locks');
});

test('account deletion is private, revokes sessions only on success, and retries partial R2 failure', async t => {
  const {env, save, call, db, objects} = await setup(t);
  await expect(await save(), 201);
  await expect(await save(), 201);
  const bob = (await expect(await save('bob'), 201)).project;
  const remove = env.CLOUD_BUCKET.delete;
  let count = 0;
  env.CLOUD_BUCKET.delete = async key => { if (++count === 2) throw new Error('partial R2 failure'); await remove(key); };
  await expect(await call('/account', {method: 'DELETE'}), 503);
  assert.equal(db.prepare("SELECT deleting FROM cloud_accounts WHERE owner = '1'").get().deleting, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_projects WHERE owner = '1'").get().total, 2);
  assert.equal((await expect(await call('/status'), 200)).account.deleting, true);
  await expect(await call('/projects'), 409, 'account_deleting');
  await expect(await save(), 409, 'account_deleting');
  env.CLOUD_BUCKET.delete = remove;
  const result = await call('/account', {method: 'DELETE'});
  await expect(result, 200);
  assert.match(result.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = '1'").get().total, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_accounts WHERE owner = '1'").get().total, 0);
  assert.equal(objects.size, 1);
  assert.equal(objects.has(`private/2/${bob.id}.json`), true);
  await expect(await call(`/projects/${bob.id}`, {user: 'bob'}), 200);
  await expect(await call('/projects'), 401);
});

test('account metadata batch rollback permits retry without falsely reporting deletion', async t => {
  const fixture = await setup(t), {db, save, call, objects} = fixture;
  await expect(await save(), 201);
  fixture.intercept(sql => { if (sql === 'DELETE FROM cloud_accounts WHERE owner = ?') throw new Error('D1 failure'); });
  await expect(await call('/account', {method: 'DELETE'}), 503);
  assert.equal(objects.size, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_projects WHERE owner = '1'").get().total, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = '1'").get().total, 1);
  fixture.intercept(undefined);
  await expect(await call('/account', {method: 'DELETE'}), 200);
});

test('request bounds reject oversized, malformed, invalid UTF-8 and owner-injected uploads', async t => {
  const {call, save, db} = await setup(t);
  await expect(await call('/projects', {method: 'POST', raw: 'x', headers: {'Content-Type': 'text/plain'}}), 415);
  await expect(await call('/projects', {method: 'POST', raw: '{', headers: {'Content-Type': 'application/json'}}), 400);
  await expect(await call('/projects', {method: 'POST', raw: new Uint8Array([0xff]), headers: {'Content-Type': 'application/json'}}), 400, 'invalid_utf8');
  await expect(await call('/projects', {method: 'POST', body: {name: 'x', snapshot}, headers: {'Content-Length': String(LIMITS.projectBytes + 4097)}}), 413);
  await expect(await call('/projects', {method: 'POST', raw: 'x'.repeat(LIMITS.projectBytes + 4097), headers: {'Content-Type': 'application/json'}}), 413);
  for (const name of ['', ' ', 'x'.repeat(101), 'bad\u0000name']) await expect(await call('/projects', {method: 'POST', body: {name, snapshot}}), 400);
  await expect(await call('/projects', {method: 'POST', body: {name: 'x', snapshot: {...snapshot, version: 999}}}), 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_projects').get().total, 0);
  await expect(await save(), 201);
});

async function begin(fixture) {
  const result = await fixture.call('/oauth/start', {method: 'POST', user: null});
  const body = await expect(result, 200);
  const url = new URL(body.url), cookie = result.headers.get('Set-Cookie').split(';')[0];
  return {url, cookie, state: url.searchParams.get('state')};
}

function oauthMock(t, {scope = '', identity = {id: 12345, login: 'github-owner'}, redirect = false} = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    assert.equal(options.redirect, 'manual');
    if (redirect) return new Response('', {status: 302, headers: {Location: 'https://attacker.invalid'}});
    if (url === 'https://github.com/login/oauth/access_token') return Response.json({access_token: 'offline_fake_ephemeral_token', token_type: 'bearer', scope});
    assert.equal(url, 'https://api.github.com/user');
    assert.equal(options.headers.Authorization, 'Bearer offline_fake_ephemeral_token');
    return Response.json(identity);
  });
  return calls;
}

test('OAuth code flow is dedicated, one-time, cookie-bound, PKCE-bound and short-lived', async t => {
  const fixture = await setup(t), {db, env} = fixture;
  const calls = oauthMock(t), flow = await begin(fixture);
  assert.equal(flow.url.origin, 'https://github.com');
  assert.equal(flow.url.pathname, '/login/oauth/authorize');
  assert.equal(flow.url.searchParams.get('client_id'), env.CLOUD_GITHUB_CLIENT_ID);
  assert.equal(flow.url.searchParams.get('redirect_uri'), `${ORIGIN}/api/cloud/oauth/callback`);
  assert.equal(flow.url.searchParams.has('scope'), false);
  assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256');
  const saved = db.prepare('SELECT * FROM cloud_oauth').get();
  assert.notEqual(saved.state, flow.state);
  assert.equal(saved.expires <= timestamp() + 300, true);
  assert.equal(flow.url.searchParams.get('code_challenge'), await digest(saved.verifier));
  const callback = cookie => new Request(`${ORIGIN}/api/cloud/oauth/callback?state=${flow.state}&code=offlinecode`, {headers: {Cookie: cookie, 'Sec-Fetch-Site': 'cross-site'}});
  await expect(await handleCloud(callback(''), env), 400);
  assert.equal(calls.length, 0);
  const result = await handleCloud(callback(flow.cookie), env);
  assert.equal(result.status, 200);
  const sessionCookies = result.headers.getSetCookie();
  assert.equal(sessionCookies.length, 2);
  assert.match(sessionCookies[0], /Path=\/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax/);
  assert.match(sessionCookies[1], /Max-Age=0/);
  assert.match(result.headers.get('Content-Security-Policy'), /default-src 'none'/);
  const html = await result.text();
  assert.match(html, /window.opener.postMessage/);
  assert.doesNotMatch(html, /offlinecode|offline_fake|client.secret|github-owner/);
  assert.equal(calls.length, 2);
  const params = calls[0].options.body;
  assert.equal(params.get('client_secret'), env.CLOUD_GITHUB_CLIENT_SECRET);
  assert.equal(params.get('code_verifier'), saved.verifier);
  const sessionToken = sessionCookies[0].split(';')[0].split('=')[1];
  assert.equal(db.prepare('SELECT owner FROM cloud_sessions WHERE token = ?').get(await digest(sessionToken)).owner, '12345');
  assert.equal(db.prepare('SELECT token FROM cloud_sessions WHERE token = ?').get(sessionToken), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_oauth').get().total, 0);
  await expect(await handleCloud(callback(flow.cookie), env), 400);
  assert.equal(calls.length, 2, 'state replay never reaches GitHub');
});

test('OAuth expired/duplicate state, unexpected scopes, invalid identity and redirects fail closed', async t => {
  const fixture = await setup(t), {env, db} = fixture;
  let calls = oauthMock(t);
  const expired = await begin(fixture);
  db.prepare('UPDATE cloud_oauth SET expires = ?').run(timestamp() - 1);
  const callback = (flow, extra = '') => new Request(`${ORIGIN}/api/cloud/oauth/callback?state=${flow.state}&code=offlinecode${extra}`, {headers: {Cookie: flow.cookie}});
  await expect(await handleCloud(callback(expired), env), 400);
  const duplicate = await begin(fixture);
  await expect(await handleCloud(callback(duplicate, `&state=${duplicate.state}`), env), 400);
  assert.equal(calls.length, 0);
  for (const invalid of [{scope: 'repo'}, {scope: null}, {identity: {id: '123', login: 'bad'}}, {identity: {id: 123, login: '<script>'}}, {redirect: true}]) {
    calls = oauthMock(t, invalid);
    const flow = await begin(fixture);
    await expect(await handleCloud(callback(flow), env), 502, 'identity_unavailable');
    assert.ok(calls.length <= 2);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_accounts').get().total, 2);
});

test('repeated logins retain at most five hashed sessions, and an account-scoped logout does not affect others', async t => {
  const fixture = await setup(t), {env, db, call} = fixture;
  oauthMock(t);
  for (let index = 0; index < 7; index++) {
    const flow = await begin(fixture);
    const result = await handleCloud(new Request(`${ORIGIN}/api/cloud/oauth/callback?state=${flow.state}&code=offlinecode`, {
      headers: {Cookie: flow.cookie},
    }), env);
    assert.equal(result.status, 200);
    await result.body.cancel();
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = '12345'").get().total, 5);
  await expect(await call('/logout', {method: 'POST'}), 200);
  await expect(await call('/projects', {user: 'bob'}), 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = '12345'").get().total, 5);
});

test('OAuth pending states are bounded and logout/expiry revoke opaque sessions', async t => {
  const {db, call} = await setup(t);
  for (let index = 0; index < 100; index++) db.prepare('INSERT INTO cloud_oauth VALUES (?, ?, ?)').run(String(index), 'offline', timestamp() + 300);
  await expect(await call('/oauth/start', {method: 'POST', user: null}), 429, 'sign_in_busy');
  const result = await call('/logout', {method: 'POST'});
  await expect(result, 200);
  assert.match(result.headers.get('Set-Cookie'), /Max-Age=0/);
  await expect(await call('/projects'), 401);
  db.prepare('UPDATE cloud_sessions SET expires = ?').run(timestamp() - 1);
  await expect(await call('/projects', {user: 'bob'}), 401);
});
