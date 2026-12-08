import {MAX_SESSION_BYTES, parseSession, stringifySession} from '../src/session.js';

const ROOT = '/api/cloud';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function cloudRequest(path, options = {}) {
  const timeout = AbortSignal.timeout(30000);
  const result = await fetch(`${ROOT}${path}`, {...options, credentials: 'same-origin', cache: 'no-store',
    redirect: 'error', signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    headers: {'Content-Type': 'application/json', ...options.headers}});
  if (!result.ok) {
    const error = new Error('Cloud request failed.');
    error.status = result.status;
    // Only the server's fixed error codes are kept; nothing else from the body is shown.
    try { const code = (await result.json())?.error; if (typeof code === 'string' && /^[a-z_]{1,40}$/.test(code)) error.code = code; } catch { /* no code */ }
    throw error;
  }
  return result;
}

export async function saveCloud(name, {graph, view}) {
  // The shared session contract strips/rejects renderer state before upload.
  const snapshot = JSON.parse(stringifySession(graph, view));
  return (await cloudRequest('/projects', {method: 'POST', body: JSON.stringify({name, snapshot})})).json();
}

// `signal` cancels the download; a cancelled load rejects and never returns a session.
export async function loadCloud(id, {signal} = {}) {
  if (!UUID.test(id)) throw new Error('Invalid project.');
  const session = await readSnapshot(await cloudRequest(`/projects/${id}`, signal ? {signal} : {}));
  signal?.throwIfAborted();
  return session;
}

// Which signed-in account a status describes, so a list loaded for one account is never
// shown under another. Built from the linked identities, the provider and the handle.
export function accountKey(account) {
  if (!account) return '';
  const identities = (account.identities ?? []).map(item => `${item.provider}:${item.name}`).sort();
  return JSON.stringify([account.provider, account.handle ?? null, identities]);
}

// Same limits and checks for a private project and a shared one: the bytes are untrusted.
async function readSnapshot(result) {
  if (result.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      (result.headers.has('Content-Length') && Number(result.headers.get('Content-Length')) > MAX_SESSION_BYTES)) {
    await result.body?.cancel();
    throw new Error('Invalid snapshot.');
  }
  if (!result.body) throw new Error('Empty snapshot.');
  const reader = result.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SESSION_BYTES) { await reader.cancel(); throw new Error('Snapshot too large.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const source = new TextDecoder('utf-8', {fatal: true}).decode(await new Blob(chunks).arrayBuffer());
  // Downloads are untrusted even when saved by this user; never bypass this.
  return parseSession(source);
}

export async function deleteCloud(id) {
  if (!UUID.test(id)) throw new Error('Invalid project.');
  return cloudRequest(`/projects/${id}`, {method: 'DELETE'});
}

// The only places a sign-in popup may be sent, per provider.
const AUTHORIZE = Object.freeze({
  github: 'https://github.com/login/oauth/authorize',
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
});
export const PROVIDER_NAMES = Object.freeze(Object.keys(AUTHORIZE));

export function authorizationUrl(value, provider) {
  const url = new URL(value);
  if (!Object.hasOwn(AUTHORIZE, provider) || `${url.origin}${url.pathname}` !== AUTHORIZE[provider] ||
      url.username || url.password || url.hash) {
    throw new Error('Invalid authorization destination.');
  }
  return url.href;
}

// `link` adds the provider to the signed-in account instead of signing in.
export async function startSignIn(provider, {link = false} = {}) {
  if (!PROVIDER_NAMES.includes(provider)) throw new Error('Unknown provider.');
  const result = await (await cloudRequest(`/oauth/${provider}/${link ? 'link' : 'start'}`, {method: 'POST'})).json();
  return authorizationUrl(result.url, provider);
}

export async function unlinkIdentity(provider) {
  if (!PROVIDER_NAMES.includes(provider)) throw new Error('Unknown provider.');
  return cloudRequest(`/identities/${provider}`, {method: 'DELETE'});
}

export const HANDLE = /^(?=.{3,30}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

// The address a share link opens, or null when the path is not one.
export function sharePath(pathname) {
  const match = /^\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  return match && HANDLE.test(match[1]) && SLUG.test(match[2]) ? {handle: match[1], slug: match[2]} : null;
}

export function shareUrl(origin, handle, slug) {
  if (!HANDLE.test(handle) || !SLUG.test(slug)) throw new Error('Invalid share link.');
  return `${origin}/${handle}/${slug}`;
}

// A readable handle suggestion from the display name; the user can change it.
export function suggestHandle(name) {
  const base = String(name ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '');
  return HANDLE.test(base) ? base : '';
}

export async function setHandle(handle) {
  if (!HANDLE.test(handle)) throw new Error('Invalid handle.');
  return (await cloudRequest('/handle', {method: 'PUT', body: JSON.stringify({handle})})).json();
}

export async function shareProject(id, slug = '') {
  if (!UUID.test(id) || (slug && !SLUG.test(slug))) throw new Error('Invalid share.');
  return (await cloudRequest(`/projects/${id}/share`, {method: 'PUT', body: JSON.stringify(slug ? {slug} : {})})).json();
}

export async function unshareProject(id) {
  if (!UUID.test(id)) throw new Error('Invalid project.');
  return cloudRequest(`/projects/${id}/share`, {method: 'DELETE'});
}

// Public and read-only: no cookie is needed or sent.
export async function loadShare(handle, slug) {
  if (!HANDLE.test(handle) || !SLUG.test(slug)) throw new Error('Invalid share link.');
  const result = await fetch(`/api/share/${handle}/${slug}`, {credentials: 'omit', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(30000)});
  if (!result.ok) { const error = new Error('Share unavailable.'); error.status = result.status; throw error; }
  let name = '';
  try { name = decodeURIComponent(result.headers.get('X-NetView-Name') ?? '').slice(0, 100); } catch { /* keep empty */ }
  return {name, session: await readSnapshot(result)};
}
