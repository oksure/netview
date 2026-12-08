import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {cloudConfigured, cloudProviders, handleCloud, LIMITS, LOCK_SECONDS} from '../worker.js';

// The cloud tables live in the shared service D1, next to the inference tables.
const schema = await readFile(new URL('../../schema.sql', import.meta.url), 'utf8');
const wrangler = JSON.parse(await readFile(new URL('../../wrangler.jsonc', import.meta.url), 'utf8'));
const ORIGIN = 'https://example.invalid';
const SESSION = '__Host-netview-cloud';
const OAUTH = '__Host-netview-oauth';
const GOOGLE_SCOPE = 'openid https://www.googleapis.com/auth/userinfo.profile';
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
  const env = {CLOUD_ENABLED: 'true', CLOUD_ORIGIN: ORIGIN,
    CLOUD_GITHUB_CLIENT_ID: 'test-github-client', CLOUD_GITHUB_CLIENT_SECRET: 'offline-fake-github-secret',
    NETVIEW_GOOGLE_CLIENT_ID: '000-offline.apps.googleusercontent.com', NETVIEW_GOOGLE_CLIENT_SECRET: 'offline-fake-google-secret',
    DB: binding, CLOUD_BUCKET: {
      async put(key, body) { calls.push(['put', key]); objects.set(key, body); return {key, size: Buffer.byteLength(body)}; },
      async get(key) { calls.push(['get', key]); const body = objects.get(key); return body === undefined ? null : {
        size: Buffer.byteLength(body), body: new Response(body).body,
      }; },
      async delete(key) { calls.push(['delete', key]); objects.delete(key); },
      // R2 pages a listing; two keys per page exercise the cursor.
      async list({prefix, cursor}) {
        calls.push(['list', prefix]);
        const keys = [...objects.keys()].filter(key => key.startsWith(prefix)).sort(), start = Number(cursor ?? 0);
        const truncated = start + 2 < keys.length;
        return {objects: keys.slice(start, start + 2).map(key => ({key})), truncated, ...(truncated ? {cursor: String(start + 2)} : {})};
      },
    }};
  const tokens = {alice: 'A'.repeat(43), bob: 'B'.repeat(43)};
  const owners = {alice: crypto.randomUUID(), bob: crypto.randomUUID()};
  for (const [index, login] of ['alice', 'bob'].entries()) {
    db.prepare('INSERT INTO cloud_accounts (owner) VALUES (?)').run(owners[login]);
    db.prepare("INSERT INTO cloud_identities VALUES ('github', ?, ?, ?, ?)").run(String(index + 1), owners[login], login, timestamp());
    db.prepare("INSERT INTO cloud_sessions VALUES (?, ?, 'github', ?)").run(await digest(tokens[login]), owners[login], timestamp() + 3600);
  }
  function request(path, {method = 'GET', user = 'alice', body, headers = {}, raw} = {}) {
    return new Request(`${ORIGIN}/api/cloud${path}`, {method, headers: {
      Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', Cookie: user ? `${SESSION}=${tokens[user]}` : '',
      ...(body !== undefined ? {'Content-Type': 'application/json'} : {}), ...headers,
    }, ...(body !== undefined ? {body: JSON.stringify(body)} : raw !== undefined ? {body: raw} : {})});
  }
  const call = (path, options) => handleCloud(request(path, options), env);
  const save = (user = 'alice', name = 'Private') => call('/projects', {method: 'POST', user, body: {name, snapshot}});
  const count = (sql, ...values) => db.prepare(sql).get(...values).total;
  return {db, env, objects, calls, tokens, owners, request, call, save, count, intercept: fn => { intercept = fn; }};
}

async function expect(result, status, error) {
  assert.equal(result.status, status);
  assert.match(result.headers.get('Cache-Control'), /no-store/);
  const body = await result.json();
  if (error) assert.equal(body.error, error);
  return body;
}

// OAuth callbacks land in the sign-in popup, so they answer with a small HTML page.
async function expectPage(result, status, outcome) {
  assert.equal(result.status, status);
  assert.match(result.headers.get('Content-Type'), /^text\/html/);
  assert.match(result.headers.get('Cache-Control'), /no-store/);
  assert.match(result.headers.get('Content-Security-Policy'), /default-src 'none'; script-src 'nonce-/);
  const html = await result.text();
  assert.equal(html.match(/data-result="([a-z_]+)"/)[1], outcome);
  assert.match(html, /postMessage\(\{type:'netview-cloud-auth',ok:(true|false),result:'[a-z_]+'\},"https:\/\/example\.invalid"\)/);
  assert.ok(html.includes(`result:'${outcome}'`));
  assert.match(html, ['ok', 'linked'].includes(outcome) ? /ok:true/ : /ok:false/);
  return html;
}

test('disabled by default: the committed config without secrets reports enabled:false and touches nothing', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('disabled cloud must not fetch'));
  // The committed flag may be on; without provider secrets the deployed config still stays off.
  assert.ok(['true', 'false'].includes(wrangler.vars.CLOUD_ENABLED));
  const forbidden = () => { throw new Error('disabled cloud must not read D1 or R2'); };
  const deployed = {...wrangler.vars, get DB() { return forbidden(); }, get CLOUD_BUCKET() { return forbidden(); }};
  for (const env of [deployed, {}, {...wrangler.vars, CLOUD_ENABLED: undefined}]) {
    assert.equal(cloudConfigured(env), false);
    const status = await handleCloud(new Request('https://netview.hwpark.net/api/cloud/status'), env);
    assert.deepEqual(await expect(status, 200), {enabled: false, error: 'cloud_disabled'});
    for (const [path, method] of [['/oauth/github/start', 'POST'], ['/oauth/google/start', 'POST'],
      ['/oauth/google/callback?state=x&code=y', 'GET'], ['/projects', 'GET'], ['/account', 'DELETE']]) {
      await expect(await handleCloud(new Request(`https://netview.hwpark.net/api/cloud${path}`, {method}), env), 503, 'cloud_disabled');
    }
  }
});

test('explicit enable, shared DB, private bucket, HTTPS origin and at least one provider are all required', async t => {
  const {env, request, calls} = await setup(t);
  assert.equal(cloudConfigured(env), true);
  assert.deepEqual(cloudProviders(env), ['github', 'google']);
  for (const [key, value] of [['CLOUD_ENABLED', undefined], ['CLOUD_ENABLED', 'false'], ['CLOUD_ENABLED', true],
    ['CLOUD_ORIGIN', 'http://example.invalid'], ['CLOUD_ORIGIN', `${ORIGIN}/`], ['CLOUD_ORIGIN', `${ORIGIN}/evil`],
    ['DB', undefined], ['CLOUD_BUCKET', undefined]]) {
    const missing = {...env, [key]: value};
    assert.equal(cloudConfigured(missing), false, key);
    assert.equal((await expect(await handleCloud(request('/status'), missing), 200)).enabled, false);
    await expect(await handleCloud(request('/projects', {method: 'POST', body: {}}), missing), 503, 'cloud_disabled');
  }
  const none = {...env, CLOUD_GITHUB_CLIENT_SECRET: '', NETVIEW_GOOGLE_CLIENT_ID: ''};
  assert.deepEqual(cloudProviders(none), []);
  assert.equal(cloudConfigured(none), false);
  assert.equal(calls.length, 0);
  await expect(await handleCloud(new Request(`${ORIGIN}/not-cloud`), env), 404, 'not_found');
});

test('a provider with missing credentials is not offered and cannot start or finish a sign-in', async t => {
  const fixture = await setup(t), {env, db, count} = fixture;
  const status = async e => (await expect(await handleCloud(fixture.request('/status', {user: null}), e), 200)).providers;
  assert.deepEqual(await status(env), ['github', 'google']);
  for (const [key, value, left] of [['NETVIEW_GOOGLE_CLIENT_SECRET', undefined, 'github'], ['NETVIEW_GOOGLE_CLIENT_SECRET', 'short', 'github'],
    ['NETVIEW_GOOGLE_CLIENT_ID', 'bad id', 'github'], ['CLOUD_GITHUB_CLIENT_ID', '', 'google'], ['CLOUD_GITHUB_CLIENT_SECRET', undefined, 'google']]) {
    const partial = {...env, [key]: value}, missing = left === 'github' ? 'google' : 'github';
    assert.deepEqual(await status(partial), [left], key);
    await expect(await handleCloud(fixture.request(`/oauth/${missing}/start`, {method: 'POST', user: null}), partial), 404, 'provider_unavailable');
    assert.equal(count('SELECT COUNT(*) AS total FROM cloud_oauth'), 0);
    await expectPage(await handleCloud(new Request(`${ORIGIN}/api/cloud/oauth/${missing}/callback?state=${'A'.repeat(43)}&code=x`), partial), 404, 'provider_unavailable');
  }
  for (const name of ['gitlab', 'constructor', 'hasownproperty']) {
    await expect(await fixture.call(`/oauth/${name}/start`, {method: 'POST', user: null}), 404, 'provider_unavailable');
  }
  // Paths outside the provider route pattern, including the retired single-provider route, are not sign-in routes.
  for (const path of ['/oauth/__proto__/start', '/oauth/start']) await expect(await fixture.call(path, {method: 'POST', user: null}), 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_oauth').get().total, 0);
});

test('authenticated same-origin owner checks apply to every private read/write', async t => {
  const {call, save, env, request, calls} = await setup(t);
  const {project} = await expect(await save(), 201);
  const before = calls.length;
  for (const [path, method] of [['/projects', 'GET'], [`/projects/${project.id}`, 'GET'], [`/projects/${project.id}`, 'DELETE'],
    ['/projects', 'POST'], ['/account', 'DELETE'], ['/logout', 'POST'], ['/oauth/github/start', 'POST'], ['/oauth/google/start', 'POST']]) {
    await expect(await call(path, {method, headers: {Origin: 'https://attacker.invalid'}}), 403, 'same_origin_required');
    await expect(await call(path, {method, headers: {'Sec-Fetch-Site': 'cross-site'}}), 403, 'same_origin_required');
    if (method !== 'GET') await expect(await call(path, {method, headers: {Origin: ''}}), 403, 'same_origin_required');
    if (!path.startsWith('/oauth/')) await expect(await call(path, {method, user: null}), 401, 'sign_in_required');
  }
  await expect(await handleCloud(new Request('https://wrong.invalid/api/cloud/status'), env), 403);
  await expect(await call('/status', {headers: {Cookie: `${SESSION}=${'A'.repeat(43)}; ${SESSION}=${'A'.repeat(43)}`}}), 200);
  assert.equal((await (await call('/status', {user: null})).json()).account, null);
  assert.deepEqual((await expect(await call('/status'), 200)).account, {provider: 'github', name: 'alice', handle: null, deleting: false,
    identities: [{provider: 'github', name: 'alice'}]});
  assert.equal(calls.length, before);
  assert.equal(new URL(request('/status').url).origin, ORIGIN);
});

test('private list/load/delete never accept a client owner, object key, or public URL', async t => {
  const {call, save, objects, calls, owners} = await setup(t);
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
  await expect(await call('/projects', {method: 'POST', body: {name: 'x', snapshot, owner: owners.bob}}), 400);
  assert.equal(calls.length, before, 'no R2 operation for another owner');
  await expect(await call(`/projects/${a.id}`, {method: 'DELETE'}), 200);
  assert.equal(objects.has(`private/${owners.alice}/${a.id}.json`), false);
  assert.equal(objects.has(`private/${owners.bob}/${b.id}.json`), true);
});

test('ten-project quota is atomic, immutable, and counts incomplete uploads', async t => {
  const {save, call, db, env, owners, count} = await setup(t);
  assert.deepEqual([LIMITS.projects, LIMITS.bytes], [10, 100_000_000]);
  for (let index = 0; index < 10; index++) await expect(await save(), 201);
  await expect(await save(), 409, 'storage_quota');
  const rows = db.prepare('SELECT * FROM cloud_projects WHERE owner = ?').all(owners.alice);
  assert.equal(rows.length, 10);
  assert.ok(rows.reduce((sum, row) => sum + row.bytes, 0) <= LIMITS.bytes);
  assert.throws(() => db.prepare('INSERT INTO cloud_projects VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), owners.alice, 'overflow', 1, 'pending', timestamp()), /cloud_quota/);
  // The byte bound sits at exactly 100 MB, in the trigger as well as in the Worker's INSERT.
  const insert = (bytes, owner = owners.bob) => db.prepare('INSERT INTO cloud_projects VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), owner, 'b', bytes, 'ready', timestamp());
  for (let index = 0; index < 8; index++) insert(12_000_000);
  insert(4_000_000);
  assert.throws(() => insert(1), /cloud_quota/);
  assert.throws(() => db.prepare('UPDATE cloud_projects SET owner = ? WHERE id = ?').run(owners.bob, rows[0].id), /cloud_immutable/);
  assert.throws(() => db.prepare('INSERT INTO cloud_projects VALUES (?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), owners.bob, 'large', LIMITS.projectBytes + 1, 'pending', timestamp()));
  await expect(await call(`/projects/${rows[0].id}`, {method: 'PUT'}), 405);
  await expect(await call(`/projects/${rows[0].id}`, {method: 'DELETE'}), 200);
  env.CLOUD_BUCKET.put = async () => { throw new Error('offline fail'); };
  await expect(await save(), 503);
  await expect(await save(), 409, 'storage_quota');
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_projects WHERE owner = ?', owners.alice), 10);
});

test('daily write reservations follow the provider identity across project/account deletion and recreation', async t => {
  const {db, env, save, call, count} = await setup(t);
  const day = new Date().toISOString().slice(0, 10);
  const identity = await digest(`${day}:github:1`);
  db.prepare('INSERT INTO cloud_daily_writes VALUES (?, ?, ?)').run(identity, day, 29);
  env.CLOUD_BUCKET.put = async () => { throw new Error('ambiguous write'); };
  await expect(await save(), 503);
  const row = db.prepare('SELECT * FROM cloud_projects').get();
  assert.equal(row.state, 'pending');
  await expect(await call(`/projects/${row.id}`, {method: 'DELETE'}), 200);
  await expect(await save(), 409, 'account_busy_or_write_limit');
  assert.equal(db.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ?').get(identity).writes, 30);
  await expect(await call('/account', {method: 'DELETE'}), 200);
  // A recreated account gets a new random owner id but keeps the same provider identity.
  const recreated = crypto.randomUUID();
  db.prepare('INSERT INTO cloud_accounts (owner) VALUES (?)').run(recreated);
  db.prepare("INSERT INTO cloud_identities VALUES ('github', '1', ?, 'alice', ?)").run(recreated, timestamp());
  db.prepare("INSERT INTO cloud_sessions VALUES (?, ?, 'github', ?)").run(await digest('A'.repeat(43)), recreated, timestamp() + 3600);
  await expect(await save(), 409, 'account_busy_or_write_limit');
  db.prepare('DELETE FROM cloud_daily_writes WHERE identity = ?').run(identity);
  db.prepare('INSERT INTO cloud_daily_writes VALUES (?, ?, ?)').run('old-day-identity', '2000-01-01', 30);
  await expect(await save(), 503);
  assert.equal(db.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ?').get(identity).writes, 1);
  assert.equal(count("SELECT COUNT(*) AS total FROM cloud_daily_writes WHERE day = '2000-01-01'"), 0);
});

test('ambiguous R2 put and D1 commit failures retain metadata and quota for private cleanup', async t => {
  const fixture = await setup(t), {env, db, call, save, objects} = fixture;
  const put = env.CLOUD_BUCKET.put;
  env.CLOUD_BUCKET.put = async (...args) => { await put(...args); throw new Error('contains secret do not echo'); };
  const failed = await expect(await save(), 503, 'cloud_unavailable');
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
  const first = db.prepare('SELECT * FROM cloud_projects').get();
  assert.equal(first.state, 'pending');
  assert.equal(objects.size, 0, 'the ambiguous write is removed at once; the pending row stays for the quota');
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
  const {env, save, call, db, owners} = await setup(t);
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
  assert.equal(db.prepare('SELECT mutation FROM cloud_accounts WHERE owner = ?').get(owners.alice).mutation, null);
});

test('a lock left by a dead request is taken over only after LOCK_SECONDS', async t => {
  const {db, call, save, owners} = await setup(t);
  const lock = value => db.prepare('UPDATE cloud_accounts SET mutation = ? WHERE owner = ?').run(value, owners.alice);
  const held = () => db.prepare('SELECT mutation FROM cloud_accounts WHERE owner = ?').get(owners.alice).mutation;
  // A recent lock is respected by saves and deletion alike, and left in place.
  lock(`${timestamp() - LOCK_SECONDS + 60}:live`);
  await expect(await save(), 409, 'account_busy_or_write_limit');
  await expect(await call('/account', {method: 'DELETE'}), 409);
  assert.equal(held(), `${timestamp() - LOCK_SECONDS + 60}:live`);
  // A lock older than the bound (a Worker that died, or a lost unlock) no longer blocks.
  lock(`${timestamp() - LOCK_SECONDS - 1}:dead`);
  await expect(await save(), 201);
  assert.equal(held(), null);
  // A lock from before locks carried a time is stamped on first contact, then expires the same way.
  lock('interrupted');
  await expect(await save(), 409);
  const stamped = held();
  assert.match(stamped, /^\d+:interrupted$/);
  assert.ok(Math.abs(Number(stamped.split(':')[0]) - timestamp()) <= 2);
  await expect(await save(), 409);
  assert.equal(held(), stamped, 'stamped once, not pushed forward');
  lock(`${timestamp() - LOCK_SECONDS - 1}:interrupted`);
  await expect(await call('/account', {method: 'DELETE'}), 200);
});

test('a project whose object is gone but whose row delete failed shows as incomplete and can be retried', async t => {
  const fixture = await setup(t), {call, save, db, objects, owners} = fixture;
  await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice-lab'}}), 200);
  const project = (await expect(await save(), 201)).project;
  await expect(await call(`/projects/${project.id}/share`, {method: 'PUT', body: {slug: 'gone'}}), 200);
  fixture.intercept(sql => { if (sql === 'DELETE FROM cloud_projects WHERE id = ? AND owner = ?') throw new Error('D1 failure'); });
  await expect(await call(`/projects/${project.id}`, {method: 'DELETE'}), 503);
  fixture.intercept(undefined);
  assert.equal(objects.has(`private/${owners.alice}/${project.id}.json`), false);
  const listed = (await expect(await call('/projects'), 200)).projects;
  assert.deepEqual(listed.map(row => [row.id, row.state, row.share]), [[project.id, 'pending', null]]);
  await expect(await call(`/projects/${project.id}`), 409, 'project_incomplete');
  await expect(await call(`/projects/${project.id}/share`, {method: 'PUT', body: {}}), 404, 'project_not_found');
  await expect(await call(`/projects/${project.id}`, {method: 'DELETE'}), 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_projects').get().total, 0);
});

test('an ambiguous put is cleaned up, and account deletion sweeps the owner prefix for late objects', async t => {
  const {env, db, call, save, objects, owners} = await setup(t);
  await expect(await save('bob'), 201);
  const put = env.CLOUD_BUCKET.put;
  // The put times out from the Worker's view; its write is cleaned up at once.
  env.CLOUD_BUCKET.put = async (...args) => { await put(...args); throw new Error('timed out'); };
  await expect(await save(), 503);
  const row = db.prepare('SELECT * FROM cloud_projects WHERE owner = ?').get(owners.alice);
  assert.equal(row.state, 'pending');
  assert.equal(objects.has(`private/${owners.alice}/${row.id}.json`), false);
  // ...but it may land after that cleanup, and the pending row may be gone by then.
  objects.set(`private/${owners.alice}/${row.id}.json`, '{}');
  db.prepare('DELETE FROM cloud_projects WHERE id = ?').run(row.id);
  for (let index = 0; index < 3; index++) objects.set(`private/${owners.alice}/${crypto.randomUUID()}.json`, '{}');
  env.CLOUD_BUCKET.put = put;
  await expect(await call('/account', {method: 'DELETE'}), 200);
  assert.deepEqual([...objects.keys()].filter(key => key.startsWith(`private/${owners.alice}/`)), []);
  assert.equal([...objects.keys()].filter(key => key.startsWith(`private/${owners.bob}/`)).length, 1, 'only the owner prefix');
});

test('a save whose row vanished before commit removes its own object', async t => {
  const {env, db, save, objects, owners} = await setup(t);
  const put = env.CLOUD_BUCKET.put;
  env.CLOUD_BUCKET.put = async (key, ...rest) => { const result = await put(key, ...rest); db.prepare('DELETE FROM cloud_projects WHERE owner = ?').run(owners.alice); return result; };
  await expect(await save(), 503, 'storage_unavailable');
  assert.equal(objects.size, 0);
});

test('account deletion is private, revokes sessions only on success, and retries partial R2 failure', async t => {
  const {env, save, call, db, objects, owners, count} = await setup(t);
  await expect(await save(), 201);
  await expect(await save(), 201);
  const bob = (await expect(await save('bob'), 201)).project;
  const remove = env.CLOUD_BUCKET.delete;
  let deletes = 0;
  env.CLOUD_BUCKET.delete = async key => { if (++deletes === 2) throw new Error('partial R2 failure'); await remove(key); };
  await expect(await call('/account', {method: 'DELETE'}), 503);
  assert.equal(db.prepare('SELECT deleting FROM cloud_accounts WHERE owner = ?').get(owners.alice).deleting, 1);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_projects WHERE owner = ?', owners.alice), 2);
  assert.equal((await expect(await call('/status'), 200)).account.deleting, true);
  await expect(await call('/projects'), 409, 'account_deleting');
  await expect(await save(), 409, 'account_deleting');
  env.CLOUD_BUCKET.delete = remove;
  const result = await call('/account', {method: 'DELETE'});
  await expect(result, 200);
  assert.match(result.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = ?', owners.alice), 0);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_accounts WHERE owner = ?', owners.alice), 0);
  assert.equal(objects.size, 1);
  assert.equal(objects.has(`private/${owners.bob}/${bob.id}.json`), true);
  await expect(await call(`/projects/${bob.id}`, {user: 'bob'}), 200);
  await expect(await call('/projects'), 401);
});

test('account metadata batch rollback permits retry without falsely reporting deletion', async t => {
  const fixture = await setup(t), {save, call, objects, owners, count} = fixture;
  await expect(await save(), 201);
  fixture.intercept(sql => { if (sql === 'DELETE FROM cloud_accounts WHERE owner = ?') throw new Error('D1 failure'); });
  await expect(await call('/account', {method: 'DELETE'}), 503);
  assert.equal(objects.size, 0);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_projects WHERE owner = ?', owners.alice), 1);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = ?', owners.alice), 1);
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

// OAuth fixtures. Every provider endpoint is intercepted; nothing leaves the process.
async function begin(fixture, provider) {
  const result = await fixture.call(`/oauth/${provider}/start`, {method: 'POST', user: null});
  const body = await expect(result, 200);
  const url = new URL(body.url), cookie = result.headers.get('Set-Cookie').split(';')[0];
  return {provider, url, cookie, state: url.searchParams.get('state')};
}

const callbackRequest = (flow, {cookie = flow.cookie, query = `state=${flow.state}&code=offline-code`, provider = flow.provider} = {}) =>
  new Request(`${ORIGIN}/api/cloud/oauth/${provider}/callback?${query}`, {headers: {Cookie: cookie, 'Sec-Fetch-Site': 'cross-site'}});

function githubMock(t, {token = {}, identity = {id: 12345, login: 'github-owner'}, redirect = false, tokenStatus = 200} = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    assert.equal(options.redirect, 'manual');
    if (redirect) return new Response('', {status: 302, headers: {Location: 'https://attacker.invalid'}});
    if (url === 'https://github.com/login/oauth/access_token') {
      return Response.json({access_token: 'offline_fake_ephemeral_token', token_type: 'bearer', scope: '', ...token}, {status: tokenStatus});
    }
    assert.equal(url, 'https://api.github.com/user');
    assert.equal(options.headers.Authorization, 'Bearer offline_fake_ephemeral_token');
    return Response.json(identity);
  });
  return calls;
}

function googleMock(t, {token = {}, identity = {sub: '110169484474386276334', name: 'Google Owner', email: 'owner@example.invalid',
  email_verified: true, picture: 'https://example.invalid/p.png'}, tokenStatus = 200, userStatus = 200} = {}) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    assert.equal(options.redirect, 'manual');
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({access_token: 'ya29.offline-fake-token', token_type: 'Bearer', expires_in: 3599,
        scope: GOOGLE_SCOPE, id_token: 'offline.fake.idtoken', ...token}, {status: tokenStatus});
    }
    assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
    assert.equal(options.headers.Authorization, 'Bearer ya29.offline-fake-token');
    return Response.json(identity, {status: userStatus});
  });
  return calls;
}

test('GitHub start keeps the dedicated no-scope PKCE flow on the fixed per-provider callback', async t => {
  const fixture = await setup(t), {db, env} = fixture;
  const flow = await begin(fixture, 'github');
  assert.equal(`${flow.url.origin}${flow.url.pathname}`, 'https://github.com/login/oauth/authorize');
  assert.equal(flow.url.searchParams.get('client_id'), env.CLOUD_GITHUB_CLIENT_ID);
  assert.equal(flow.url.searchParams.get('redirect_uri'), `${ORIGIN}/api/cloud/oauth/github/callback`);
  assert.equal(flow.url.searchParams.has('scope'), false);
  assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256');
  const saved = db.prepare('SELECT * FROM cloud_oauth').get();
  assert.equal(saved.provider, 'github');
  assert.notEqual(saved.state, flow.state);
  assert.equal(saved.state, await digest(flow.state));
  assert.equal(saved.expires <= timestamp() + 300, true);
  assert.equal(flow.url.searchParams.get('code_challenge'), await digest(saved.verifier));
  assert.match(flow.cookie, /^__Host-netview-oauth=[A-Za-z0-9_-]{43}$/);
});

test('Google start asks only for openid profile with S256 PKCE on the registered callback', async t => {
  const fixture = await setup(t), {db, env} = fixture;
  const result = await fixture.call('/oauth/google/start', {method: 'POST', user: null});
  assert.match(result.headers.get('Set-Cookie'), /^__Host-netview-oauth=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=300; Secure; HttpOnly; SameSite=Lax$/);
  const url = new URL((await expect(result, 200)).url);
  assert.equal(`${url.origin}${url.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('client_id'), env.NETVIEW_GOOGLE_CLIENT_ID);
  assert.equal(url.searchParams.get('redirect_uri'), `${ORIGIN}/api/cloud/oauth/google/callback`);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'openid profile');
  assert.doesNotMatch(url.href, /email|include_granted_scopes|access_type=offline/);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const saved = db.prepare('SELECT * FROM cloud_oauth').get();
  assert.equal(saved.provider, 'google');
  assert.equal(saved.state, await digest(url.searchParams.get('state')));
  assert.equal(url.searchParams.get('code_challenge'), await digest(saved.verifier));
  assert.equal(url.searchParams.has('code_verifier'), false);
});

test('GitHub callback is one-time, cookie-bound, PKCE-bound and stores only the numeric id and login', async t => {
  const fixture = await setup(t), {db, env} = fixture;
  const calls = githubMock(t), flow = await begin(fixture, 'github');
  const saved = db.prepare('SELECT * FROM cloud_oauth').get();
  await expectPage(await handleCloud(callbackRequest(flow, {cookie: ''}), env), 400, 'invalid_oauth_state');
  assert.equal(calls.length, 0);
  const result = await handleCloud(callbackRequest(flow), env);
  const sessionCookies = result.headers.getSetCookie();
  const html = await expectPage(result, 200, 'ok');
  assert.equal(sessionCookies.length, 2);
  assert.match(sessionCookies[0], /^__Host-netview-cloud=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax$/);
  assert.match(sessionCookies[1], /^__Host-netview-oauth=; .*Max-Age=0/);
  assert.doesNotMatch(html, /offline-code|offline_fake|secret|github-owner/);
  assert.equal(calls.length, 2);
  const params = calls[0].options.body;
  assert.equal(params.get('client_id'), env.CLOUD_GITHUB_CLIENT_ID);
  assert.equal(params.get('client_secret'), env.CLOUD_GITHUB_CLIENT_SECRET);
  assert.equal(params.get('code_verifier'), saved.verifier);
  assert.equal(params.get('redirect_uri'), `${ORIGIN}/api/cloud/oauth/github/callback`);
  assert.equal(params.has('grant_type'), false);
  const sessionToken = sessionCookies[0].split(';')[0].split('=')[1];
  const account = db.prepare(`SELECT a.owner, a.deleting, a.mutation, i.provider, i.provider_subject, i.display_name
    FROM cloud_sessions s JOIN cloud_accounts a ON a.owner = s.owner JOIN cloud_identities i ON i.owner = a.owner
    WHERE s.token = ?`).get(await digest(sessionToken));
  assert.deepEqual({...account, owner: undefined}, {owner: undefined, provider: 'github', provider_subject: '12345',
    display_name: 'github-owner', deleting: 0, mutation: null});
  assert.match(account.owner, /^[0-9a-f-]{36}$/);
  assert.notEqual(account.owner, '12345', 'storage keys never use the provider id');
  assert.equal(db.prepare('SELECT token FROM cloud_sessions WHERE token = ?').get(sessionToken), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_oauth').get().total, 0);
  await expectPage(await handleCloud(callbackRequest(flow), env), 400, 'invalid_oauth_state');
  assert.equal(calls.length, 2, 'state replay never reaches GitHub');
  const status = await handleCloud(fixture.request('/status', {headers: {Cookie: `${SESSION}=${sessionToken}`}}), env);
  assert.deepEqual((await expect(status, 200)).account, {provider: 'github', name: 'github-owner', handle: null, deleting: false,
    identities: [{provider: 'github', name: 'github-owner'}]});
});

test('Google callback exchanges the code with PKCE and keeps only sub and display name, never email', async t => {
  const fixture = await setup(t), {db, env} = fixture;
  const calls = googleMock(t), flow = await begin(fixture, 'google');
  const saved = db.prepare('SELECT * FROM cloud_oauth').get();
  // Google codes contain '/' and '.', and Google adds scope/authuser/prompt to the callback.
  const code = '4/0AeanS0offline.fake_code-value';
  const query = `state=${flow.state}&code=${encodeURIComponent(code)}&scope=${encodeURIComponent(GOOGLE_SCOPE)}&authuser=0&prompt=consent`;
  const result = await handleCloud(callbackRequest(flow, {query}), env);
  const sessionCookies = result.headers.getSetCookie();
  const html = await expectPage(result, 200, 'ok');
  assert.doesNotMatch(html, /offline|Google Owner|example\.invalid\/p|owner@/);
  assert.deepEqual(calls.map(call => call.url), ['https://oauth2.googleapis.com/token', 'https://openidconnect.googleapis.com/v1/userinfo']);
  const params = calls[0].options.body;
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.equal(params.get('code'), code);
  assert.equal(params.get('code_verifier'), saved.verifier);
  assert.equal(params.get('client_id'), env.NETVIEW_GOOGLE_CLIENT_ID);
  assert.equal(params.get('client_secret'), env.NETVIEW_GOOGLE_CLIENT_SECRET);
  assert.equal(params.get('redirect_uri'), `${ORIGIN}/api/cloud/oauth/google/callback`);
  const token = sessionCookies[0].split(';')[0].split('=')[1];
  const account = db.prepare(`SELECT i.* FROM cloud_sessions s JOIN cloud_identities i ON i.owner = s.owner
    WHERE s.token = ?`).get(await digest(token));
  assert.equal(account.provider, 'google');
  assert.equal(account.provider_subject, '110169484474386276334');
  assert.equal(account.display_name, 'Google Owner');
  const everything = JSON.stringify(['cloud_accounts', 'cloud_identities', 'cloud_sessions', 'cloud_oauth', 'cloud_daily_writes']
    .map(table => db.prepare(`SELECT * FROM ${table}`).all()));
  assert.doesNotMatch(everything, /owner@example|example\.invalid\/p\.png|ya29|offline\.fake/);
  const status = await handleCloud(fixture.request('/status', {headers: {Cookie: `${SESSION}=${token}`}}), env);
  assert.deepEqual((await expect(status, 200)).account, {provider: 'google', name: 'Google Owner', handle: null, deleting: false,
    identities: [{provider: 'google', name: 'Google Owner'}]});
});

test('GitHub Enterprise Managed User logins (with an underscore) can sign in', async t => {
  const fixture = await setup(t), {db, env} = fixture;
  githubMock(t, {identity: {id: 777, login: 'octo_corp'}});
  const flow = await begin(fixture, 'github');
  await expectPage(await handleCloud(callbackRequest(flow), env), 200, 'ok');
  assert.equal(db.prepare("SELECT display_name FROM cloud_identities WHERE provider_subject = '777'").get().display_name, 'octo_corp');
});

test('the same login again reuses the account, and equal subjects at different providers stay separate', async t => {
  const fixture = await setup(t), {db, env, count} = fixture;
  for (const name of ['First Name', 'Renamed‮\u0000 Owner']) {
    googleMock(t, {identity: {sub: '42', name}});
    await expectPage(await handleCloud(callbackRequest(await begin(fixture, 'google')), env), 200, 'ok');
  }
  githubMock(t, {identity: {id: 42, login: 'same-number'}});
  await expectPage(await handleCloud(callbackRequest(await begin(fixture, 'github')), env), 200, 'ok');
  const rows = db.prepare("SELECT * FROM cloud_identities WHERE provider_subject = '42' ORDER BY provider").all();
  assert.deepEqual(rows.map(row => [row.provider, row.display_name]), [['github', 'same-number'], ['google', 'Renamed Owner']]);
  assert.notEqual(rows[0].owner, rows[1].owner);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = ?', rows[1].owner), 2);
  assert.throws(() => db.prepare("UPDATE cloud_identities SET provider_subject = '43' WHERE owner = ?").run(rows[0].owner), /cloud_immutable/);
  assert.throws(() => db.prepare("UPDATE cloud_identities SET owner = ? WHERE owner = ?").run(rows[1].owner, rows[0].owner), /cloud_immutable/);
  const spare = crypto.randomUUID();
  db.prepare('INSERT INTO cloud_accounts (owner) VALUES (?)').run(spare);
  assert.throws(() => db.prepare("INSERT INTO cloud_identities VALUES ('google', '42', ?, 'x', 0)").run(spare), /UNIQUE/);
  assert.throws(() => db.prepare("INSERT INTO cloud_identities VALUES ('google', '43', ?, 'x', 0)").run(rows[1].owner), /UNIQUE/);
  // A missing or unusable display name is stored empty; long names are bounded by code points.
  googleMock(t, {identity: {sub: 'no-name'}});
  await expectPage(await handleCloud(callbackRequest(await begin(fixture, 'google')), env), 200, 'ok');
  googleMock(t, {identity: {sub: 'long-name', name: '가'.repeat(150)}});
  await expectPage(await handleCloud(callbackRequest(await begin(fixture, 'google')), env), 200, 'ok');
  assert.equal(db.prepare("SELECT display_name FROM cloud_identities WHERE provider_subject = 'no-name'").get().display_name, '');
  assert.equal(db.prepare("SELECT display_name FROM cloud_identities WHERE provider_subject = 'long-name'").get().display_name, '가'.repeat(100));
});

test('state mismatch fails closed for both providers before any provider request', async t => {
  const fixture = await setup(t), {env, db, count} = fixture;
  for (const provider of ['github', 'google']) {
    const calls = provider === 'github' ? githubMock(t) : googleMock(t);
    const flow = await begin(fixture, provider), other = await begin(fixture, provider);
    for (const options of [{cookie: ''}, {cookie: other.cookie}, {cookie: `${flow.cookie}; ${flow.cookie}`},
      {query: `state=${flow.state}&state=${flow.state}&code=x`}, {query: `state=${flow.state}&code=x&code=y`},
      {query: 'code=x'}, {query: `state=${'C'.repeat(43)}&code=x`, cookie: `${OAUTH}=${'C'.repeat(43)}`},
      {provider: provider === 'github' ? 'google' : 'github'}]) {
      await expectPage(await handleCloud(callbackRequest(flow, options), env), 400, 'invalid_oauth_state');
    }
    assert.equal(calls.length, 0, `${provider}: no upstream call on a state mismatch`);
    // A callback at the wrong provider does not consume the flow; the right one still works.
    await expectPage(await handleCloud(callbackRequest(flow), env), 200, 'ok');
    assert.equal(calls.length, 2);
  }
  googleMock(t);
  const expired = await begin(fixture, 'google');
  db.prepare('UPDATE cloud_oauth SET expires = ?').run(timestamp() - 1);
  await expectPage(await handleCloud(callbackRequest(expired), env), 400, 'invalid_oauth_state');
  const wrongHost = await begin(fixture, 'google');
  await expectPage(await handleCloud(new Request(`https://other.invalid/api/cloud/oauth/google/callback?state=${wrongHost.state}&code=x`,
    {headers: {Cookie: wrongHost.cookie}}), env), 400, 'invalid_oauth_state');
  // The two seeded accounts plus one per provider from the successful callbacks above.
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_accounts'), 4);
});

test('a provider error or cancelled consent consumes the state and never reaches the token endpoint', async t => {
  const fixture = await setup(t), {env, count} = fixture;
  for (const provider of ['github', 'google']) {
    const calls = provider === 'github' ? githubMock(t) : googleMock(t);
    const flow = await begin(fixture, provider);
    const html = await expectPage(await handleCloud(callbackRequest(flow, {query: `state=${flow.state}&error=access_denied&error_description=%3Cscript%3E`}), env), 400, 'oauth_denied');
    assert.doesNotMatch(html, /access_denied|<script>alert|error_description/);
    assert.match(html, /로그인하지 못했습니다/);
    await expectPage(await handleCloud(callbackRequest(flow), env), 400, 'invalid_oauth_state');
    assert.equal(calls.length, 0);
    const bad = await begin(fixture, provider);
    await expectPage(await handleCloud(callbackRequest(bad, {query: `state=${bad.state}&code=${encodeURIComponent('<bad code>')}`}), env), 400, 'invalid_oauth_state');
    assert.equal(calls.length, 0);
  }
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_oauth'), 0);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_accounts'), 2);
});

test('provider token and identity failures fail closed without creating accounts or echoing upstream text', async t => {
  const fixture = await setup(t), {env, count} = fixture;
  const cases = [
    ['github', {token: {scope: 'repo'}}], ['github', {token: {scope: null}}], ['github', {token: {error: 'bad_verification_code'}}],
    ['github', {token: {token_type: 'mac'}}], ['github', {tokenStatus: 500}], ['github', {redirect: true}],
    ['github', {identity: {id: '123', login: 'bad'}}], ['github', {identity: {id: 123, login: '<script>'}}],
    ['google', {tokenStatus: 400, token: {error: 'invalid_grant', error_description: 'secret upstream text'}}],
    ['google', {token: {scope: `${GOOGLE_SCOPE} https://www.googleapis.com/auth/userinfo.email`}}], ['google', {token: {scope: 'openid email profile'}}],
    ['google', {token: {scope: 'profile'}}], ['google', {token: {scope: undefined}}], ['google', {token: {token_type: 'mac'}}],
    ['google', {token: {access_token: 'has space'}}], ['google', {userStatus: 401}],
    ['google', {identity: {name: 'No subject'}}], ['google', {identity: {sub: 12345}}], ['google', {identity: {sub: 'bad/subject'}}],
    ['google', {identity: {sub: 'x'.repeat(256)}}],
  ];
  for (const [provider, options] of cases) {
    const calls = provider === 'github' ? githubMock(t, options) : googleMock(t, options);
    const flow = await begin(fixture, provider);
    const html = await expectPage(await handleCloud(callbackRequest(flow), env), 502, 'identity_unavailable');
    assert.doesNotMatch(html, /secret|invalid_grant|bad_verification/, JSON.stringify(options));
    assert.ok(calls.length >= 1 && calls.length <= 2);
  }
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_accounts'), 2);
  assert.equal(count('SELECT COUNT(*) AS total FROM cloud_sessions'), 2);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('network secret'); });
  const flow = await begin(fixture, 'google');
  const html = await expectPage(await handleCloud(callbackRequest(flow), env), 503, 'cloud_unavailable');
  assert.doesNotMatch(html, /network secret/);
});

test('repeated logins retain at most five hashed sessions, and an account-scoped logout does not affect others', async t => {
  const fixture = await setup(t), {env, db, call} = fixture;
  githubMock(t);
  for (let index = 0; index < 7; index++) await expectPage(await handleCloud(callbackRequest(await begin(fixture, 'github')), env), 200, 'ok');
  const owner = db.prepare("SELECT owner FROM cloud_identities WHERE provider = 'github' AND provider_subject = '12345'").get().owner;
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = ?').get(owner).total, 5);
  await expect(await call('/logout', {method: 'POST'}), 200);
  await expect(await call('/projects', {user: 'bob'}), 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_sessions WHERE owner = ?').get(owner).total, 5);
});

test('one client cannot hold more than its pending sign-in share, and the key needs the salt', async t => {
  const {env, db, request} = await setup(t);
  const salted = {...env, NETVIEW_CLIENT_SALT: 'offline-salt-0123456789abcdef0123456789'};
  const from = (ip, e = salted) => handleCloud(request('/oauth/github/start', {method: 'POST', user: null, headers: {'CF-Connecting-IP': ip}}), e);
  for (let index = 0; index < LIMITS.pendingPerClient; index++) await expect(await from('203.0.113.9'), 200);
  await expect(await from('203.0.113.9'), 429, 'sign_in_busy');
  await expect(await from('2001:db8:1:2::5'), 200);
  await expect(await from('2001:db8:1:2::6'), 200);
  const clients = db.prepare('SELECT DISTINCT client FROM cloud_oauth').all().map(row => row.client);
  assert.equal(clients.length, 2);
  for (const client of clients) assert.match(client, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM cloud_oauth').all()), /203\.0\.113|2001:db8/);
  await expect(await from('198.51.100.7', env), 503, 'sign_in_unavailable');
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM cloud_oauth').get().total, LIMITS.pendingPerClient + 2);
});

test('OAuth pending states are bounded and logout/expiry revoke opaque sessions', async t => {
  const {db, call} = await setup(t);
  const fill = db.prepare("INSERT INTO cloud_oauth (state, provider, verifier, expires) VALUES (?, 'google', ?, ?)");
  for (let index = 0; index < 1000; index++) fill.run(String(index), 'offline', timestamp() + 300);
  for (const provider of ['github', 'google']) await expect(await call(`/oauth/${provider}/start`, {method: 'POST', user: null}), 429, 'sign_in_busy');
  const result = await call('/logout', {method: 'POST'});
  await expect(result, 200);
  assert.match(result.headers.get('Set-Cookie'), /Max-Age=0/);
  await expect(await call('/projects'), 401);
  db.prepare('UPDATE cloud_sessions SET expires = ?').run(timestamp() - 1);
  await expect(await call('/projects', {user: 'bob'}), 401);
});

// Linking a second provider to the signed-in account, and unlinking it again.
async function beginLink(fixture, provider, user = 'alice') {
  const result = await fixture.call(`/oauth/${provider}/link`, {method: 'POST', user});
  const body = await expect(result, 200);
  const url = new URL(body.url), flowCookie = result.headers.get('Set-Cookie').split(';')[0];
  return {provider, url, state: url.searchParams.get('state'), cookie: [flowCookie, `${SESSION}=${fixture.tokens[user]}`].join('; ')};
}
const identitiesOf = (db, owner) => db.prepare('SELECT provider, provider_subject FROM cloud_identities WHERE owner = ? ORDER BY provider')
  .all(owner).map(row => `${row.provider}:${row.provider_subject}`);

test('a signed-in account links a second provider, and that provider then signs in to the same account', async t => {
  const fixture = await setup(t), {db, env, owners, call} = fixture;
  googleMock(t, {identity: {sub: 'g-alice', name: 'Alice G'}});
  const flow = await beginLink(fixture, 'google');
  assert.equal(db.prepare('SELECT link_owner FROM cloud_oauth').get().link_owner, owners.alice);
  const result = await handleCloud(callbackRequest(flow), env);
  await expectPage(result, 200, 'linked');
  assert.doesNotMatch(result.headers.get('Set-Cookie') ?? '', new RegExp(`${SESSION}=`), 'linking keeps the current session');
  assert.deepEqual(identitiesOf(db, owners.alice), ['github:1', 'google:g-alice']);
  assert.deepEqual((await expect(await call('/status'), 200)).account.identities,
    [{provider: 'github', name: 'alice'}, {provider: 'google', name: 'Alice G'}]);
  googleMock(t, {identity: {sub: 'g-alice', name: 'Alice G'}});
  const login = await handleCloud(callbackRequest(await begin(fixture, 'google')), env);
  await expectPage(login, 200, 'ok');
  const token = login.headers.getSetCookie().find(value => value.startsWith(`${SESSION}=`)).split(';')[0].split('=')[1];
  assert.equal(db.prepare('SELECT owner FROM cloud_sessions WHERE token = ?').get(await digest(token)).owner, owners.alice);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_accounts').get().n, 2, 'no new account was created');
  await expect(await call('/oauth/google/link', {method: 'POST'}), 409, 'provider_already_linked');
});

test('an identity held by another account, a second identity of one provider, or a swapped session cannot be linked', async t => {
  const fixture = await setup(t), {db, env, owners, tokens} = fixture;
  // Alice already holds GitHub 1, so she cannot add another GitHub identity.
  await expect(await fixture.call('/oauth/github/link', {method: 'POST'}), 409, 'provider_already_linked');
  await expect(await fixture.call('/oauth/google/link', {method: 'POST', user: null}), 401, 'sign_in_required');
  db.prepare("INSERT INTO cloud_identities VALUES ('google', 'g-bob', ?, 'Bob G', 0)").run(owners.bob);
  googleMock(t, {identity: {sub: 'g-bob'}});
  await expectPage(await handleCloud(callbackRequest(await beginLink(fixture, 'google')), env), 409, 'identity_in_use');
  assert.deepEqual(identitiesOf(db, owners.alice), ['github:1']);
  assert.deepEqual(identitiesOf(db, owners.bob), ['github:2', 'google:g-bob']);
  // A link flow started by alice cannot finish in a browser now signed in as bob.
  googleMock(t, {identity: {sub: 'g-new'}});
  const flow = await beginLink(fixture, 'google');
  const swapped = flow.cookie.replace(tokens.alice, tokens.bob);
  await expectPage(await handleCloud(callbackRequest(flow, {cookie: swapped}), env), 401, 'sign_in_required');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cloud_identities WHERE provider_subject = 'g-new'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_oauth').get().n, 0, 'the flow was consumed');
  // Nor without any session at all.
  const bare = await beginLink(fixture, 'google');
  await expectPage(await handleCloud(callbackRequest(bare, {cookie: bare.cookie.split(';')[0]}), env), 401, 'sign_in_required');
});

test('unlinking removes one sign-in method, never the last, and keeps projects and the session', async t => {
  const fixture = await setup(t), {db, owners, call, save} = fixture;
  db.prepare("INSERT INTO cloud_identities VALUES ('google', 'g-alice', ?, 'Alice G', 0)").run(owners.alice);
  await expect(await save(), 201);
  await expect(await call('/identities/gitlab', {method: 'DELETE'}), 404, 'identity_not_found');
  await expect(await call('/identities/github', {method: 'DELETE', headers: {Origin: 'https://attacker.invalid'}}), 403);
  assert.deepEqual(await expect(await call('/identities/github', {method: 'DELETE'}), 200), {unlinked: 'github'});
  assert.deepEqual(identitiesOf(db, owners.alice), ['google:g-alice']);
  const status = await expect(await call('/status'), 200);
  // The current session was opened through GitHub; it stays and is re-tagged to Google.
  assert.deepEqual(status.account, {provider: 'google', name: 'Alice G', handle: null, deleting: false, identities: [{provider: 'google', name: 'Alice G'}]});
  assert.equal(db.prepare('SELECT provider FROM cloud_sessions WHERE token = ?').get(await digest(fixture.tokens.alice)).provider, 'google');
  assert.equal((await expect(await call('/projects'), 200)).projects.length, 1, 'projects stay with the account');
  await expect(await call('/identities/github', {method: 'DELETE'}), 404, 'identity_not_found');
  await expect(await call('/identities/google', {method: 'DELETE'}), 409, 'last_identity');
  assert.deepEqual(identitiesOf(db, owners.alice), ['google:g-alice']);
  // The unlinked GitHub identity is free again: signing in with it creates a new, empty account.
  githubMock(t, {identity: {id: 1, login: 'alice'}});
  await expectPage(await handleCloud(callbackRequest(await begin(fixture, 'github')), fixture.env), 200, 'ok');
  const fresh = db.prepare("SELECT owner FROM cloud_identities WHERE provider = 'github' AND provider_subject = '1'").get().owner;
  assert.notEqual(fresh, owners.alice);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_projects WHERE owner = ?').get(fresh).n, 0);
});

test('the daily write budget is charged to every linked identity', async t => {
  const fixture = await setup(t), {db, owners, save} = fixture;
  db.prepare("INSERT INTO cloud_identities VALUES ('google', 'g-alice', ?, 'Alice G', 0)").run(owners.alice);
  const day = new Date().toISOString().slice(0, 10);
  const github = await digest(`${day}:github:1`), google = await digest(`${day}:google:g-alice`);
  await expect(await save(), 201);
  const writes = key => db.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ?').get(key)?.writes;
  assert.deepEqual([writes(github), writes(google)], [1, 1]);
  db.prepare('UPDATE cloud_daily_writes SET writes = 30 WHERE identity = ?').run(google);
  await expect(await save('alice', 'Second'), 409, 'account_busy_or_write_limit');
});

test('unlinking a provider ends the other sessions opened through it, but not the current one', async t => {
  const fixture = await setup(t), {db, owners, call} = fixture;
  db.prepare("INSERT INTO cloud_identities VALUES ('google', 'g-alice', ?, 'Alice G', 0)").run(owners.alice);
  const other = 'C'.repeat(43), third = 'D'.repeat(43);
  db.prepare("INSERT INTO cloud_sessions VALUES (?, ?, 'google', ?)").run(await digest(other), owners.alice, timestamp() + 3600);
  db.prepare("INSERT INTO cloud_sessions VALUES (?, ?, 'github', ?)").run(await digest(third), owners.alice, timestamp() + 3600);
  await expect(await call('/identities/google', {method: 'DELETE'}), 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_sessions WHERE token = ?').get(await digest(other)).n, 0, 'the Google session ended');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_sessions WHERE token = ?').get(await digest(third)).n, 1, 'other GitHub sessions stay');
  await expect(await call('/projects'), 200);
});

test('a newly linked identity starts the day at the account\'s highest write count', async t => {
  const fixture = await setup(t), {db, env, owners, call, save} = fixture;
  const day = new Date().toISOString().slice(0, 10);
  db.prepare('INSERT INTO cloud_daily_writes VALUES (?, ?, 30)').run(await digest(`${day}:github:1`), day);
  googleMock(t, {identity: {sub: 'g-alice', name: 'Alice G'}});
  await expectPage(await handleCloud(callbackRequest(await beginLink(fixture, 'google')), env), 200, 'linked');
  assert.equal(db.prepare('SELECT writes FROM cloud_daily_writes WHERE identity = ?').get(await digest(`${day}:google:g-alice`)).writes, 30);
  await expect(await call('/identities/github', {method: 'DELETE'}), 200);
  await expect(await save(), 409, 'account_busy_or_write_limit');
  assert.ok(owners.alice);
});

test('AI questions need a signed-in account unless the operator opens them', async t => {
  const fixture = await setup(t), {env, tokens, db, owners} = fixture;
  t.mock.method(globalThis, 'fetch', () => assert.fail('the gate answers before any upstream call'));
  const {default: worker} = await import('../../worker.js');
  const ask = (cookie, extra = {}) => worker.fetch(new Request(`${ORIGIN}/api/ask`, {method: 'POST', headers: {
    Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', Cookie: cookie}, body: '{"question":"Show neighbors"}'}), {...env, ...extra});
  const usage = () => db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'ai_daily_usage'").get().n
    ? db.prepare('SELECT COALESCE(SUM(reserved), 0) AS n FROM ai_daily_usage').get().n : 0;
  for (const cookie of ['', `${SESSION}=${'Z'.repeat(43)}`, `${SESSION}=short`]) {
    const result = await ask(cookie);
    assert.equal(result.status, 401);
    assert.deepEqual(await result.json(), {error: 'sign_in_required'});
  }
  assert.equal(usage(), 0, 'a signed-out request reserves no budget');
  // A signed-in account passes the gate; with no key configured the next check answers.
  const signed = await ask(`${SESSION}=${tokens.alice}`);
  assert.equal(signed.status, 503);
  assert.deepEqual(await signed.json(), {error: 'ai_unavailable'});
  // An account being deleted, an expired session, or a site without accounts stays signed out.
  db.prepare('UPDATE cloud_accounts SET deleting = 1 WHERE owner = ?').run(owners.bob);
  assert.equal((await ask(`${SESSION}=${tokens.bob}`)).status, 401);
  assert.equal((await ask(`${SESSION}=${tokens.alice}`, {CLOUD_ENABLED: 'false'})).status, 401);
  db.prepare('UPDATE cloud_sessions SET expires = 0 WHERE owner = ?').run(owners.alice);
  assert.equal((await ask(`${SESSION}=${tokens.alice}`)).status, 401);
  // A self-hosted copy without accounts can open AI questions to everyone.
  assert.equal((await ask('', {AI_REQUIRE_SIGN_IN: 'false', CLOUD_ENABLED: 'false'})).status, 503);
});

test('share links: a handle, a slug, read-only public access, and every way a link stops working', async t => {
  const fixture = await setup(t), {db, env, owners, call, save} = fixture;
  const {default: worker} = await import('../../worker.js');
  const open = (handle, slug, method = 'GET') => worker.fetch(new Request(`${ORIGIN}/api/share/${handle}/${slug}`, {method}), env);
  const id = (await expect(await save(), 201)).project.id;
  // A share needs a handle first.
  await expect(await call(`/projects/${id}/share`, {method: 'PUT', body: {slug: 'paper'}}), 409, 'handle_required');
  for (const handle of ['ab', '-abc', 'abc-', 'ABC', 'a_b', 'x'.repeat(31)]) await expect(await call('/handle', {method: 'PUT', body: {handle}}), 400, 'invalid_handle');
  for (const handle of ['api', 'assets', 'examples', 'docs', 'cdn-cgi']) await expect(await call('/handle', {method: 'PUT', body: {handle}}), 409, 'handle_taken');
  await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice', extra: 1}}), 400, 'invalid_handle');
  assert.deepEqual(await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice'}}), 200), {handle: 'alice'});
  await expect(await call('/handle', {method: 'PUT', user: 'bob', body: {handle: 'alice'}}), 409, 'handle_taken');
  assert.equal((await expect(await call('/status'), 200)).account.handle, 'alice');
  // Cross-site writes are refused like every other cloud write.
  await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice2'}, headers: {Origin: 'https://attacker.invalid'}}), 403);
  // Bob cannot share Alice's project.
  await expect(await call('/handle', {method: 'PUT', user: 'bob', body: {handle: 'bob'}}), 200);
  await expect(await call(`/projects/${id}/share`, {method: 'PUT', user: 'bob', body: {slug: 'stolen'}}), 404, 'project_not_found');
  assert.throws(() => db.prepare("INSERT INTO cloud_shares VALUES (?, ?, 'x', 0)").run(id, owners.bob), /cloud_share_owner/);
  // Custom slug; the public route serves the saved snapshot, uncached and unindexed.
  for (const slug of ['', '-x', 'x-', 'Upper', 'a/b', 'x'.repeat(61)].filter(Boolean)) await expect(await call(`/projects/${id}/share`, {method: 'PUT', body: {slug}}), 400, 'invalid_slug');
  assert.deepEqual(await expect(await call(`/projects/${id}/share`, {method: 'PUT', body: {slug: 'paper-2026'}}), 200), {share: {slug: 'paper-2026', handle: 'alice'}});
  assert.equal((await expect(await call('/projects'), 200)).projects[0].share, 'paper-2026');
  const opened = await open('alice', 'paper-2026');
  assert.equal(opened.status, 200);
  assert.match(opened.headers.get('Cache-Control'), /no-store/);
  assert.match(opened.headers.get('X-Robots-Tag'), /noindex/);
  assert.equal(decodeURIComponent(opened.headers.get('X-NetView-Name')), 'Private');
  assert.equal(await opened.text(), fixture.objects.get(`private/${owners.alice}/${id}.json`));
  assert.equal((await open('alice', 'paper-2026', 'POST')).status, 405);
  for (const [handle, slug] of [['alice', 'nope'], ['bob', 'paper-2026'], ['ALICE', 'paper-2026'], ['al', 'paper-2026'], ['alice', '..']]) {
    assert.equal((await open(handle, slug)).status, 404, `${handle}/${slug}`);
  }
  // A slug is unique per owner, not across owners.
  const second = (await expect(await save('alice', 'Second'), 201)).project.id;
  await expect(await call(`/projects/${second}/share`, {method: 'PUT', body: {slug: 'paper-2026'}}), 409, 'slug_taken');
  const bobs = (await expect(await save('bob', 'Bob'), 201)).project.id;
  await expect(await call(`/projects/${bobs}/share`, {method: 'PUT', user: 'bob', body: {slug: 'paper-2026'}}), 200);
  // No slug: ten random characters.
  const random = (await expect(await call(`/projects/${second}/share`, {method: 'PUT', body: {}}), 200)).share.slug;
  assert.match(random, /^[a-z0-9]{10}$/);
  assert.equal((await open('alice', random)).status, 200);
  // Renaming the slug or the handle moves the link; the old address stops working.
  await expect(await call(`/projects/${id}/share`, {method: 'PUT', body: {slug: 'renamed'}}), 200);
  assert.equal((await open('alice', 'paper-2026')).status, 404);
  assert.equal((await open('alice', 'renamed')).status, 200);
  await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice-lab'}}), 200);
  assert.equal((await open('alice', 'renamed')).status, 404);
  assert.equal((await open('alice-lab', 'renamed')).status, 200);
  // A handle given up is never handed to someone else, so an old link cannot be re-pointed;
  // the account that gave it up may take it back.
  await expect(await call('/handle', {method: 'PUT', user: 'bob', body: {handle: 'alice'}}), 409, 'handle_taken');
  assert.equal((await expect(await call('/status', {user: 'bob'}), 200)).account.handle, 'bob');
  assert.deepEqual(await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice'}}), 200), {handle: 'alice'});
  await expect(await call('/handle', {method: 'PUT', user: 'bob', body: {handle: 'alice-lab'}}), 409, 'handle_taken');
  assert.deepEqual(await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice-lab'}}), 200), {handle: 'alice-lab'});
  assert.deepEqual(db.prepare('SELECT handle, owner FROM cloud_retired_handles ORDER BY handle').all().map(row => ({...row})),
    [{handle: 'alice', owner: owners.alice}]);
  assert.deepEqual(await expect(await call('/handle', {method: 'PUT', body: {handle: 'alice-lab'}}), 200), {handle: 'alice-lab'});
  // Stopping the share, deleting the project, or deleting the account each close the link.
  await expect(await call(`/projects/${id}/share`, {method: 'DELETE'}), 200);
  assert.equal((await open('alice-lab', 'renamed')).status, 404);
  await expect(await call(`/projects/${second}`, {method: 'DELETE'}), 200);
  assert.equal((await open('alice-lab', random)).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_shares WHERE owner = ?').get(owners.alice).n, 0);
  assert.equal((await open('bob', 'paper-2026')).status, 200);
  db.prepare('UPDATE cloud_accounts SET deleting = 1 WHERE owner = ?').run(owners.bob);
  assert.equal((await open('bob', 'paper-2026')).status, 404, 'an account being deleted shares nothing');
  db.prepare('UPDATE cloud_accounts SET deleting = 0 WHERE owner = ?').run(owners.bob);
  await expect(await call('/account', {method: 'DELETE', user: 'bob'}), 200);
  assert.equal((await open('bob', 'paper-2026')).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cloud_shares').get().n, 0);
  // A deleted account's handle stays retired for everyone.
  assert.equal(db.prepare("SELECT owner FROM cloud_retired_handles WHERE handle = 'bob'").get().owner, null);
  await expect(await call('/handle', {method: 'PUT', body: {handle: 'bob'}}), 409, 'handle_taken');
  // Opening a link is rate-limited per client when the SHARE_LIMIT binding is present.
  const keys = [];
  const limited = {...env, SHARE_LIMIT: {async limit({key}) { keys.push(key); return {success: false}; }}};
  const refused = await worker.fetch(new Request(`${ORIGIN}/api/share/alice-lab/renamed`, {headers: {'CF-Connecting-IP': '203.0.113.9'}}), limited);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('Retry-After'), '60');
  assert.deepEqual(keys, ['203.0.113.9|alice-lab/renamed']);
  // With accounts off, no share is served.
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/share/alice-lab/renamed`), {...env, CLOUD_ENABLED: 'false'})).status, 404);
});
