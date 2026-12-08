import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/analytics.js', import.meta.url), 'utf8');

function run(hostname) {
  const added = [];
  const document = {
    createElement: () => ({ setAttribute(k, v) { this[k] = v; } }),
    head: { appendChild: s => added.push(s) },
  };
  vm.runInNewContext(source, { location: { hostname }, document });
  return added;
}

test('analytics loads only on the production host', () => {
  for (const host of ['localhost', '127.0.0.1', 'netview-lab.oksure.workers.dev', 'netview.hwpark.net.evil.invalid']) {
    assert.deepEqual(run(host), [], host);
  }
  const added = run('netview.hwpark.net');
  assert.deepEqual(added.map(s => new URL(s.src).origin), ['https://umami.hwpark.net']);
  const umami = added[0];
  assert.equal(umami['data-domains'], 'netview.hwpark.net');
  assert.equal(umami['data-exclude-search'], 'true');
  assert.equal(umami['data-exclude-hash'], 'true');
});

test('CSP names only the analytics hosts, in every directive', () => {
  const csp = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').match(/Content-Security-Policy: (.*)/)[1];
  const dir = name => csp.split(';').map(s => s.trim()).find(s => s.startsWith(name + ' ')).split(/\s+/).slice(1);
  assert.deepEqual(dir('script-src'), ["'self'", 'https://static.cloudflareinsights.com', 'https://umami.hwpark.net']);
  // Cloudflare's edge-injected beacon reports to this origin's /cdn-cgi/rum.
  assert.deepEqual(dir('connect-src'), ["'self'", 'https://umami.hwpark.net']);
  assert.deepEqual(dir('default-src'), ["'self'"]);
  // Checked per directive: an analytics host must not leak into, say, img-src or frame-src.
  const isExternal = v => /^(https?:|wss?:|\*)/.test(v) || v.includes('.');
  const allowed = { 'script-src': ['https://static.cloudflareinsights.com', 'https://umami.hwpark.net'],
    'connect-src': ['https://umami.hwpark.net'] };
  const directives = csp.split(';').map(d => d.trim().split(/\s+/)).filter(([name]) => name);
  assert.ok(directives.length >= 9);
  for (const [name, ...values] of directives) {
    assert.deepEqual(values.filter(isExternal), allowed[name] ?? [], name);
  }
});
