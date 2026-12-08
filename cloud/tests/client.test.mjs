import assert from 'node:assert/strict';
import test from 'node:test';
import {accountKey, authorizationUrl, cloudRequest, deleteCloud, loadCloud, PROVIDER_NAMES, saveCloud, startSignIn, unlinkIdentity} from '../client.js';
import {createSession, MAX_SESSION_BYTES} from '../../src/session.js';

const ID = '42a57bee-55a8-4d22-bdcf-b53d01f0b37a';
const graph = {name: 'Private', directed: false, nodes: [{id: 'a', label: 'A', type: '', attrs: {}}], edges: []};
const view = {path: ['a'], scope: 'all', mode: 'force', frozen: false, labels: true, expanded: [], answers: [], layout: null};

test('client uploads only session.js validated snapshots and uses private same-origin requests', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    assert.equal(url, '/api/cloud/projects');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), {name: 'Saved', snapshot: createSession(graph, view)});
    return Response.json({project: {id: ID}}, {status: 201});
  });
  assert.equal((await saveCloud('Saved', {graph, view})).project.id, ID);
  await assert.rejects(saveCloud('Saved', {graph: {...graph, nodes: []}, view}));
  assert.equal(calls, 1);
});

test('downloaded snapshots pass the shared session validator before restore', async t => {
  let source = JSON.stringify(createSession(graph, view));
  t.mock.method(globalThis, 'fetch', async () => new Response(source, {headers: {'Content-Type': 'application/json'}}));
  assert.deepEqual(await loadCloud(ID), createSession(graph, view));
  for (const value of [
    {...createSession(graph, view), version: 999},
    {...createSession(graph, view), executable: 'alert(1)'},
    {...createSession(graph, view), graph: {...graph, edges: [{source: 'a', target: 'missing', relation: ''}]}},
    {...createSession(graph, view), view: {...view, path: ['missing']}},
  ]) {
    source = JSON.stringify(value);
    await assert.rejects(loadCloud(ID));
  }
  source = '{not json';
  await assert.rejects(loadCloud(ID));
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([0xff]), {headers: {'Content-Type': 'application/json'}}));
  await assert.rejects(loadCloud(ID));
  await assert.rejects(loadCloud('../other-owner'));
  await assert.rejects(deleteCloud('../account'));
  await assert.rejects(deleteCloud(`${ID}/../../account`));
});

test('download streams are byte bounded even without Content-Length', async t => {
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(MAX_SESSION_BYTES + 1)); },
    cancel() { cancelled = true; },
  }), {headers: {'Content-Type': 'application/json'}}));
  await assert.rejects(loadCloud(ID), /too large/);
  assert.equal(cancelled, true);
});

test('client rejects failed requests, invalid MIME, excessive advertised length and unsafe auth destinations', async t => {
  for (const response of [new Response('denied', {status: 403}), new Response('<html>'),
    new Response('{}', {headers: {'Content-Type': 'application/jsonp'}}),
    new Response('{}', {headers: {'Content-Type': 'application/json', 'Content-Length': String(MAX_SESSION_BYTES + 1)}})]) {
    t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(loadCloud(ID));
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({error: 'private upstream text'}, {status: 503}));
  await assert.rejects(cloudRequest('/status'), error => error.status === 503 && !error.message.includes('upstream'));
  assert.equal(authorizationUrl('https://github.com/login/oauth/authorize?client_id=test', 'github'), 'https://github.com/login/oauth/authorize?client_id=test');
  assert.equal(authorizationUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=test', 'google'), 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test');
  for (const [url, provider] of [['javascript:alert(1)', 'github'], ['https://attacker.invalid', 'github'],
    ['https://github.com@attacker.invalid/login/oauth/authorize', 'github'], ['https://github.com/login/oauth/authorize#x', 'github'],
    ['https://github.com/login/oauth/access_token', 'github'], ['https://github.com/login/oauth/authorize', 'google'],
    ['https://accounts.google.com/o/oauth2/v2/auth', 'github'], ['https://accounts.google.com/o/oauth2/token', 'google'],
    ['https://x@accounts.google.com/o/oauth2/v2/auth', 'google'], ['https://accounts.google.com.attacker.invalid/o/oauth2/v2/auth', 'google'],
    ['https://github.com/login/oauth/authorize', 'constructor'], ['https://github.com/login/oauth/authorize', undefined]]) {
    assert.throws(() => authorizationUrl(url, provider), undefined, `${provider} ${url}`);
  }
});

test('sign-in start posts to the per-provider route and accepts only that provider destination', async t => {
  const calls = [];
  let destination = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test&state=x';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.method, options.credentials, options.redirect]);
    return Response.json({url: destination});
  });
  assert.equal(await startSignIn('google'), destination);
  assert.deepEqual(calls, [['/api/cloud/oauth/google/start', 'POST', 'same-origin', 'error']]);
  await assert.rejects(startSignIn('github'));
  destination = 'https://attacker.invalid/o/oauth2/v2/auth';
  await assert.rejects(startSignIn('google'));
  await assert.rejects(startSignIn('gitlab'));
  await assert.rejects(startSignIn('../account'));
  assert.equal(calls.length, 3);
  assert.deepEqual(PROVIDER_NAMES, ['github', 'google']);
});

test('link and unlink use their own routes, refuse unknown providers and keep only fixed error codes', async t => {
  const calls = [];
  let reply = () => Response.json({url: 'https://github.com/login/oauth/authorize?state=x'});
  t.mock.method(globalThis, 'fetch', async (url, options) => { calls.push([url, options.method]); return reply(); });
  assert.equal(await startSignIn('github', {link: true}), 'https://github.com/login/oauth/authorize?state=x');
  reply = () => Response.json({unlinked: 'google'});
  await unlinkIdentity('google');
  assert.deepEqual(calls, [['/api/cloud/oauth/github/link', 'POST'], ['/api/cloud/identities/google', 'DELETE']]);
  await assert.rejects(unlinkIdentity('../account'));
  await assert.rejects(unlinkIdentity('gitlab'));
  reply = () => Response.json({error: 'last_identity'}, {status: 409});
  await assert.rejects(unlinkIdentity('google'), error => error.status === 409 && error.code === 'last_identity');
  reply = () => Response.json({error: '<b>not a code</b>'}, {status: 409});
  await assert.rejects(unlinkIdentity('google'), error => error.status === 409 && error.code === undefined);
});

test('a cancelled project download rejects instead of returning a session to restore', async t => {
  const source = JSON.stringify(createSession(graph, view));
  let seen;
  const reply = () => new Response(source, {headers: {'Content-Type': 'application/json'}});
  t.mock.method(globalThis, 'fetch', async (url, options) => { seen = options.signal; return reply(); });
  const early = new AbortController();
  early.abort();
  await assert.rejects(loadCloud(ID, {signal: early.signal}), {name: 'AbortError'});
  assert.equal(seen.aborted, true, 'the abort reaches the request');
  // Cancelled after the bytes arrived but before the caller resumes: still no session.
  const late = new AbortController();
  t.mock.method(globalThis, 'fetch', async () => { queueMicrotask(() => late.abort()); return reply(); });
  await assert.rejects(loadCloud(ID, {signal: late.signal}), {name: 'AbortError'});
  assert.deepEqual(await loadCloud(ID, {signal: new AbortController().signal}), createSession(graph, view));
});

test('the account key changes with the signed-in account and is empty when signed out', () => {
  const alice = {provider: 'github', name: 'alice', handle: null, identities: [{provider: 'github', name: 'alice'}]};
  assert.equal(accountKey(null), '');
  assert.notEqual(accountKey(alice), '');
  assert.equal(accountKey(alice), accountKey({...alice, identities: [...alice.identities]}));
  assert.notEqual(accountKey(alice), accountKey({...alice, name: 'bob', identities: [{provider: 'github', name: 'bob'}]}));
  assert.notEqual(accountKey(alice), accountKey({...alice, provider: 'google', identities: [{provider: 'google', name: 'alice'}]}));
});
