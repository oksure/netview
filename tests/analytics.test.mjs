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

test('CSP allows exactly the analytics hosts and nothing else external', () => {
  const csp = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').match(/Content-Security-Policy: (.*)/)[1];
  const dir = name => csp.split(';').map(s => s.trim()).find(s => s.startsWith(name + ' ')).split(/\s+/).slice(1);
  assert.deepEqual(dir('script-src'), ["'self'", 'https://static.cloudflareinsights.com', 'https://umami.hwpark.net']);
  // Cloudflare's edge-injected beacon reports to this origin's /cdn-cgi/rum.
  assert.deepEqual(dir('connect-src'), ["'self'", 'https://umami.hwpark.net']);
  assert.deepEqual(dir('default-src'), ["'self'"]);
});
