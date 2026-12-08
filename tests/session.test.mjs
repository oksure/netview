import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import Papa from 'papaparse';
import {catalog} from '../src/datasets.js';
import {buildGraph, inferMapping, parseCsv} from '../src/data.js';
import {indexGraph, inquire} from '../src/inquiry.js';
import {canonicalSourceKey, canvasPng, clearSession, createSession, graphCsv, loadSession, MAX_SESSION_BYTES,
  MAX_SESSION_ROWS, parseSession, readSessionFile, safeCsvCell, saveSession, SESSION_SLOT,
  stringifySession, validateGraph, visibleCanvas, createRecipe, graphFingerprint, MAX_RECIPE_BYTES,
  parseRecipe, readRecipeFile, RecipeError, stringifyRecipe} from '../src/session.js';

const graph = () => ({name: 'Local graph', directed: true, nodes: [
  {id: '001', label: '<img src=x onerror=alert(1)>', type: 'Person', row: 2, rowSource: 'nodes',
    attrs: {score: 2, club: 'A', active: true, missing: null, note: 'line 1\nline 2', year: 2026}},
  {id: '__proto__', label: 'B', type: 'Person', row: 4, attrs: JSON.parse('{"__proto__":"literal","constructor":"own"}')},
  {id: 'isolated', label: 'Alone', type: 'Other', attrs: {}},
], edges: [
  {id: 'e1', source: '001', target: '__proto__', relation: 'works with', weight: 3.25, year: 2026, time: '2026-12-06T00:00:00Z', directed: false, row: 2, attrs: {date: '2026'}},
  {id: 'e2', source: '001', target: '__proto__', relation: 'other tie', weight: 0, directed: true, row: 3, attrs: {year: 2025}},
  {source: '001', target: '001', relation: 'self', weight: -1, row: 5},
]});
const view = () => ({path: ['001', '__proto__', '001'], scope: 'ego', mode: 'force', frozen: true,
  labels: false, expanded: ['001'], answers: [['001', {q: 'Who?', title: 'Saved', body: '<script>bad()</script>',
    refs: ['Edge #2'], rowIds: [2], plan: {op: 'outgoing', yearFilter: {target: 'edge', operator: 'gte', year: 2025}}}]], layout: {version: 1, nodes: [{id: '001', x: -12.5, y: 0, pinned: true, forceX: 4, forceY: 8}],
    camera: {x: 10, y: -3, k: 1.5}}, relation: 'works with', aiAllowed: false});
const replay = () => createSession(graph(), view());
const mutate = fn => { const saved = replay(); fn(saved); return JSON.stringify(saved); };

test('replays preserve graph data, IDs, relations, numeric weights, paths, answers, and layout', () => {
  const source = stringifySession(graph(), view());
  const saved = parseSession(source);
  assert.equal(saved.format, 'netview-session');
  assert.equal(saved.version, 1);
  assert.deepEqual(saved.graph, graph());
  assert.deepEqual(saved.view, view());
  assert.equal({}.polluted, undefined);
  const original = graph();
  const clone = createSession(original, view());
  clone.graph.nodes[0].attrs.club = 'Changed';
  assert.equal(original.nodes[0].attrs.club, 'A');
});

test('every bundled dataset can round-trip without losing typed attributes and weights', () => {
  for (const {graph, key} of catalog) {
    const saved = createSession(graph, {...view(), path: [graph.nodes[0].id], answers: [], expanded: [], layout: null});
    assert.deepEqual(parseSession(JSON.stringify(saved)).graph, graph);
    assert.equal(saved.sourceKey, key);
  }
});

test('source catalog keys are recomputed from canonical data, never trusted on import', () => {
  assert.equal(canonicalSourceKey(graph()), null);
  const canonical = structuredClone(catalog[0].graph);
  assert.equal(canonicalSourceKey(canonical), catalog[0].key);
  canonical.nodes[0].attrs = Object.fromEntries(Object.entries(canonical.nodes[0].attrs).reverse());
  assert.equal(canonicalSourceKey(canonical), catalog[0].key);
  canonical.edges[0].weight = 999;
  assert.equal(canonicalSourceKey(canonical), null);
  assert.equal(parseSession(mutate(saved => { saved.sourceKey = 'lesmis'; })).sourceKey, null);
  assert.throws(() => parseSession(mutate(saved => { saved.sourceKey = {key: 'lesmis'}; })));
});

test('saved plans reproduce answers locally with every supported year operator', () => {
  for (const op of ['neighbors', 'incoming', 'outgoing', 'relations', 'twohop', 'attributes', 'unsupported']) {
    const value = view(); value.answers[0][1].plan = {op};
    assert.deepEqual(parseSession(stringifySession(graph(), value)).view.answers[0][1].plan, {op});
  }
  for (const target of ['peer', 'edge']) for (const operator of ['gte', 'gt', 'lte', 'lt', 'eq']) {
    const value = view();
    const plan = {op: 'outgoing', yearFilter: {target, operator, year: 2025}};
    const result = inquire(indexGraph(graph()), '001', plan.op, plan.yearFilter);
    value.answers = [['001', {...result, q: 'Saved question', plan}]];
    const saved = parseSession(stringifySession(graph(), value));
    const restored = saved.view.answers[0][1];
    assert.deepEqual(restored.plan, plan);
    assert.deepEqual(inquire(indexGraph(saved.graph), '001', restored.plan.op, restored.plan.yearFilter), result);
  }
});

test('saved plan validation rejects unknown fields, operations, operators and invalid year scopes', () => {
  for (const plan of [null, {op: 'fetch'}, {op: 'neighbors', url: 'https://example.invalid'},
    {op: 'relations', yearFilter: {target: 'peer', operator: 'gte', year: 2025}},
    ...[{target: 'graph', operator: 'gte', year: 2025}, {target: 'peer', operator: 'after', year: 2025},
      {target: 'peer', operator: 'gt', year: '2025'}, {target: 'edge', operator: 'gt', year: 999},
      {target: 'edge', operator: 'gt', year: 3000}, {target: 'edge', operator: 'gt', year: 2025.5},
      {target: 'edge', operator: 'gt', year: 2025, code: 'bad()'}].map(yearFilter => ({op: 'neighbors', yearFilter}))]) {
    assert.throws(() => parseSession(mutate(saved => { saved.view.answers[0][1].plan = plan; })));
  }
});

test('unknown envelopes, future versions, invalid JSON and HTML files fail closed', () => {
  for (const source of ['', '<html>bad</html>', 'null', '[]', '{}', '42',
    mutate(saved => { saved.version = 2; }), mutate(saved => { saved.format = 'other'; }),
    mutate(saved => { saved.url = 'https://example.invalid'; }),
    mutate(saved => { saved.graph.nodes[0].color = 'url(https://example.invalid)'; }),
    mutate(saved => { saved.view.html = '<script>bad()</script>'; })]) {
    assert.throws(() => parseSession(source));
  }
});

test('rejects dangling endpoints, malformed nodes, duplicate IDs and unsafe field types', () => {
  const cases = [
    saved => { saved.graph.nodes = []; },
    saved => { saved.graph.nodes[0].id = ''; },
    saved => { saved.graph.nodes[0].id = 1; },
    saved => { saved.graph.nodes[1].id = '001'; },
    saved => { saved.graph.nodes[0].label = {html: 'x'}; },
    saved => { saved.graph.nodes[0].attrs.nested = {html: 'x'}; },
    saved => { saved.graph.nodes[0].attrs.list = ['x']; },
    saved => { saved.graph.edges[0].source = {id: '001'}; },
    saved => { saved.graph.edges[0].target = 'missing'; },
    saved => { saved.graph.edges[1].id = 'e1'; },
    saved => { saved.graph.edges[0].weight = '3'; },
    saved => { saved.graph.edges[0].year = '2026'; },
    saved => { saved.graph.edges[0].year = 2026.5; },
    saved => { saved.graph.edges[0].year = Number.MAX_SAFE_INTEGER + 1; },
    saved => { saved.graph.edges[0].time = {html: 'x'}; },
    saved => { saved.graph.nodes[0].row = -1; },
    saved => { saved.graph.nodes[0].rowSource = 'inferred'; },
    saved => { saved.graph.edges[0].directed = 'false'; },
    saved => { saved.graph.edges[0].row = 1.2; },
    saved => { saved.graph.directed = 'false'; },
    saved => { saved.graph.name = '\u0000'; },
  ];
  for (const change of cases) assert.throws(() => parseSession(mutate(change)));
  for (const weight of [NaN, Infinity, -Infinity]) {
    const value = graph(); value.edges[0].weight = weight;
    assert.throws(() => validateGraph(value));
  }
});

test('rejects prototype-shaped structural fields but retains inert attribute names and IDs', () => {
  assert.throws(() => parseSession(JSON.stringify(replay()).replace('"view":{', '"view":{"__proto__":{"polluted":true},')));
  assert.equal(parseSession(stringifySession(graph(), view())).graph.nodes[1].attrs.__proto__, 'literal');
  const value = graph(); value.nodes[0].attrs = Object.create({polluted: true});
  assert.throws(() => validateGraph(value));
  assert.equal({}.polluted, undefined);
});

test('validates all view IDs, modes, booleans, saved answers and evidence records', () => {
  const cases = [
    saved => { saved.view.path = []; },
    saved => { saved.view.path = ['missing']; },
    saved => { saved.view.scope = 'unknown'; },
    saved => { saved.view.mode = 'unknown'; },
    saved => { saved.view.frozen = 'false'; },
    saved => { saved.view.labels = 1; },
    saved => { saved.view.relation = {html: 'x'}; },
    saved => { saved.view.aiAllowed = 'false'; },
    saved => { saved.view.expanded = ['001', '001']; },
    saved => { saved.view.expanded = ['missing']; },
    saved => { saved.view.answers[0][0] = 'missing'; },
    saved => { saved.view.answers.push(saved.view.answers[0]); },
    saved => { saved.view.answers[0].push('extra'); },
    saved => { saved.view.answers[0][1].body = {html: 'x'}; },
    saved => { saved.view.answers[0][1].refs = [{href: 'https://example.invalid'}]; },
    saved => { saved.view.answers[0][1].rowIds = [999]; },
    saved => { saved.view.answers[0][1].q = 'x'.repeat(401); },
    saved => { saved.view.answers[0][1].body = 'x'.repeat(16385); },
    saved => { saved.view.answers[0][1].op = 'fetch'; },
  ];
  for (const change of cases) assert.throws(() => parseSession(mutate(change)));
});

test('layout only accepts known finite coordinates, camera values, and graph IDs', () => {
  const cases = [
    saved => { saved.view.layout.nodes[0].id = 'missing'; },
    saved => { saved.view.layout.nodes.push(saved.view.layout.nodes[0]); },
    saved => { saved.view.layout.nodes[0].x = '1'; },
    saved => { saved.view.layout.nodes[0].x = 1e10; },
    saved => { saved.view.layout.nodes[0].onclick = 'bad()'; },
    saved => { saved.view.layout.camera.k = 0; },
    saved => { saved.view.layout.camera.k = -1; },
    saved => { saved.view.layout.camera.k = 1001; },
    saved => { saved.view.layout.camera.y = null; },
    saved => { saved.view.layout.version = 2; },
    saved => { saved.view.layout.nodes[0].pinned = 1; },
    saved => { delete saved.view.layout.nodes[0].forceY; },
  ];
  for (const change of cases) assert.throws(() => parseSession(mutate(change)));
  const value = view(); value.layout.nodes[0].x = Infinity;
  assert.throws(() => createSession(graph(), value));
  for (const mode of ['force', 'circle', 'columns']) assert.equal(createSession(graph(), {...view(), mode}).view.mode, mode);
});

test('optional view collections default without inventing graph or navigation state', () => {
  const value = view(); delete value.answers; delete value.expanded; delete value.layout;
  assert.deepEqual(createSession(graph(), value).view, {...value, answers: [], expanded: [], layout: null});
  value.answers = [['001', {q: '', title: 'Attributes', body: 'Text', refs: []}]];
  assert.deepEqual(createSession(graph(), value).view.answers[0][1].rowIds, []);
});

test('caps UTF-8 input bytes before JSON parsing and refuses large files before reading', async () => {
  assert.throws(() => parseSession(' '.repeat(MAX_SESSION_BYTES + 1)), /12 MiB/);
  assert.throws(() => parseSession('é'.repeat(MAX_SESSION_BYTES / 2 + 1)), /12 MiB/);
  let read = false;
  await assert.rejects(readSessionFile({size: MAX_SESSION_BYTES + 1, text() { read = true; }}), /12 MiB/);
  assert.equal(read, false);
  assert.deepEqual(await readSessionFile({size: 100, text: async () => JSON.stringify(replay())}), replay());
  await assert.rejects(readSessionFile({size: 1, text: async () => 'x'.repeat(MAX_SESSION_BYTES + 1)}), /12 MiB/);
});

test('caps records, attributes, strings and view collections', () => {
  const value = graph();
  value.nodes = Array.from({length: MAX_SESSION_ROWS}, (_, i) => ({id: String(i), label: 'A', type: 'T', attrs: {}}));
  value.edges = [];
  assert.equal(validateGraph(value).nodes.length, MAX_SESSION_ROWS);
  value.nodes.push({id: 'extra', label: 'Extra', type: 'T'});
  assert.throws(() => validateGraph(value));
  assert.throws(() => parseSession(mutate(saved => { saved.graph.edges = Array(MAX_SESSION_ROWS + 1).fill(saved.graph.edges[0]); })));
  assert.throws(() => parseSession(mutate(saved => { saved.graph.nodes[0].attrs = Object.fromEntries(Array.from({length: 101}, (_, i) => [String(i), 'x'])); })));
  assert.throws(() => parseSession(mutate(saved => { saved.graph.nodes[0].label = 'x'.repeat(16385); })));
  assert.throws(() => parseSession(mutate(saved => { saved.view.path = Array(1001).fill('001'); })));
  assert.throws(() => parseSession(mutate(saved => { saved.view.answers = Array(501).fill(saved.view.answers[0]); })));
});

test('aggregate replay limit also applies to exports and prevents overwriting the local slot', () => {
  const local = storage(); saveSession(local, graph(), view());
  const previous = local.getItem(SESSION_SLOT);
  const value = {name: 'Large', directed: false, nodes: Array.from({length: 800}, (_, i) =>
    ({id: String(i), label: 'x'.repeat(16384), type: 'T', attrs: {}})), edges: []};
  const state = {...view(), path: ['0'], expanded: [], answers: [], layout: null};
  assert.throws(() => stringifySession(value, state), /12 MiB/);
  assert.throws(() => saveSession(local, value, state), /12 MiB/);
  assert.equal(local.getItem(SESSION_SLOT), previous);
});

function storage() {
  const entries = new Map();
  return {entries, getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key)};
}

test('local slot is only written explicitly, validated on load, and cleared without touching other keys', () => {
  const local = storage(); local.setItem('other-app', 'keep');
  createSession(graph(), view());
  assert.equal(local.getItem(SESSION_SLOT), null);
  assert.throws(() => loadSession(local), /No replay/);
  saveSession(local, graph(), view());
  assert.deepEqual(loadSession(local), replay());
  local.setItem(SESSION_SLOT, '{"version":9000}');
  assert.throws(() => loadSession(local));
  clearSession(local);
  assert.equal(local.getItem(SESSION_SLOT), null);
  assert.equal(local.getItem('other-app'), 'keep');
});

test('storage quota/security errors are surfaced, and failed validation never overwrites a slot', () => {
  for (const method of ['getItem', 'setItem', 'removeItem']) {
    const local = storage(); local[method] = () => { throw new Error('denied'); };
    assert.throws(() => ({getItem: () => loadSession(local), setItem: () => saveSession(local, graph(), view()), removeItem: () => clearSession(local)})[method](), /denied/);
  }
  const local = storage(); saveSession(local, graph(), view());
  const previous = local.getItem(SESSION_SLOT);
  const invalid = graph(); invalid.edges[0].source = 'missing';
  assert.throws(() => saveSession(local, invalid, view()));
  assert.equal(local.getItem(SESSION_SLOT), previous);
});

test('CSV exports contain IDs, provenance, relation text, weights and scalar attrs without collisions', () => {
  const nodes = Papa.parse(graphCsv(graph(), 'nodes'), {header: true}).data;
  assert.equal(nodes[0].id, '001');
  assert.equal(nodes[0].label, graph().nodes[0].label);
  assert.equal(nodes[0]['attrs.note'], 'line 1\nline 2');
  assert.equal(nodes[0]['attrs.year'], '2026');
  assert.equal(nodes[0].rowSource, 'nodes');
  assert.equal(nodes[1]['attrs.__proto__'], 'literal');
  const source = graphCsv(graph(), 'edges');
  assert.equal(source.charCodeAt(0), 0xfeff);
  const edges = Papa.parse(source, {header: true}).data;
  assert.equal(edges.length, 3);
  assert.deepEqual(edges[0], {id: 'e1', source: '001', target: '__proto__', relation: 'works with', weight: '3.25', year: '2026', time: '2026-12-06T00:00:00Z', directed: 'false', row: '2', 'attrs.date': '2026', 'attrs.year': ''});
  assert.equal(edges[1].directed, 'true');
  assert.equal(edges[2].directed, '');
  assert.equal(edges[1]['attrs.year'], '2025');
  assert.equal(edges[1].weight, '0');
  assert.equal(edges[2].weight, "'-1");
  assert.throws(() => graphCsv(graph(), 'links'));
  const empty = graph(); empty.edges = [];
  assert.equal(Papa.parse(graphCsv(empty, 'edges')).data.length, 1);
});

test('spreadsheet formula escaping applies to values, IDs, attributes and headers', () => {
  for (const value of ['=1+1', '+cmd', '-2+1', '@SUM(A1)', ' \t=cmd', '\r=cmd', '\n+cmd', '\tplain']) {
    assert.equal(safeCsvCell(value), `'${value}`);
  }
  for (const value of ['plain', '001', 'a,b', 'a"b', 'inside\ntext', '<b>text</b>', '0']) assert.equal(safeCsvCell(value), value);
  const value = graph(); value.nodes[0].label = ' =HYPERLINK("https://example.invalid")';
  value.nodes[0].attrs['=header'] = '+formula';
  const parsed = Papa.parse(graphCsv(value, 'nodes'), {header: true}).data;
  assert.equal(parsed[0].label, `'${value.nodes[0].label}`);
  assert.equal(parsed[0]['attrs.=header'], "'+formula");
});

test('CSV quotes commas, embedded quotes, Unicode and CRLF fields', () => {
  const value = graph(); value.nodes[0].attrs.note = '한글,"quoted"\r\nnext';
  const parsed = Papa.parse(graphCsv(value, 'nodes'), {header: true});
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.data[0]['attrs.note'], value.nodes[0].attrs.note);
});

test('edges-only imports replay generated nodes and all temporal metadata without inventing provenance', () => {
  const edgeTable = parseCsv('source,target,relation,weight,year,time,custom\n001,002,cites,2.5,2026,2026-12-06,raw\n002,003,extends,0,2025,2025-01-01,later');
  const imported = buildGraph({edgeTable, edgeMapping: inferMapping(edgeTable.columns, 'edges')});
  const state = {...view(), path: ['001'], expanded: [], answers: [], layout: null};
  assert.deepEqual(parseSession(stringifySession(imported, state)).graph, imported);
  const parsed = Papa.parse(graphCsv(imported, 'edges'), {header: true}).data;
  assert.equal(parsed[0].year, '2026');
  assert.equal(parsed[0].time, '2026-12-06');
  assert.equal(parsed[0]['attrs.custom'], 'raw');
  delete imported.nodes[0].row;
  imported.nodes[0].rowSource = 'edges';
  imported.nodes[0].attrs.inferred = true;
  const saved = parseSession(stringifySession(imported, state));
  assert.equal(Object.hasOwn(saved.graph.nodes[0], 'row'), false);
  assert.equal(saved.graph.nodes[0].attrs.inferred, true);
  assert.equal(saved.graph.nodes[0].rowSource, 'edges');
  assert.equal(Papa.parse(graphCsv(saved.graph, 'nodes'), {header: true}).data[0].rowSource, 'edges');
});

test('PNG captures the supplied actual canvas, preserving dimensions and handling failures', async () => {
  const png = new Blob(['actual pixels'], {type: 'image/png'});
  let calls = 0;
  const canvas = {width: 800, height: 600, toBlob(callback, type) { calls += 1; assert.equal(type, 'image/png'); callback(png); }};
  assert.equal(await canvasPng(canvas), png);
  assert.equal(calls, 1);
  assert.equal(canvas.width, 800);
  await assert.rejects(canvasPng(null), /graph view/);
  await assert.rejects(canvasPng({...canvas, width: 0}), /graph view/);
  await assert.rejects(canvasPng({...canvas, width: 10000, height: 10000}), /too large/);
  await assert.rejects(canvasPng({...canvas, toBlob(callback) { callback(null); }}), /failed/);
  await assert.rejects(canvasPng({...canvas, toBlob() { throw Error('tainted'); }}), /cannot be exported/);
});

test('PNG export flattens the transparent canvas onto the given background', async () => {
  const png = new Blob(['flat pixels'], {type: 'image/png'}), ops = [];
  const flat = {getContext: () => ({set fillStyle(v) { ops.push(['fill', v]); }, fillRect: (...a) => ops.push(['rect', ...a]),
    drawImage: (source, x, y) => ops.push(['draw', source, x, y])}), toBlob(callback) { ops.push(['blob', this.width, this.height]); callback(png); }};
  const canvas = {width: 800, height: 600, ownerDocument: {createElement: tag => (ops.push(['create', tag]), flat)},
    toBlob() { throw Error('the transparent source must not be exported directly'); }};
  assert.equal(await canvasPng(canvas, '#0c1119'), png);
  assert.deepEqual(ops, [['create', 'canvas'], ['fill', '#0c1119'], ['rect', 0, 0, 800, 600], ['draw', canvas, 0, 0], ['blob', 800, 600]]);
});

test('canvas selection excludes hidden graph and force-graph picking canvases', () => {
  const prior = globalThis.getComputedStyle;
  globalThis.getComputedStyle = canvas => canvas.style;
  try {
    const canvas = (options = {}) => ({width: 600, height: 400, style: {visibility: 'visible', display: 'block', opacity: '1'},
      getBoundingClientRect: () => ({width: 600, height: 400}), closest: () => null, ...options});
    const hidden = canvas({closest: () => ({hidden: true})});
    const picking = canvas({style: {visibility: 'hidden', display: 'block', opacity: '1'}});
    const shown = canvas();
    const root = {querySelectorAll(selector) { assert.equal(selector, '.plot canvas'); return [hidden, picking, shown]; }};
    assert.equal(visibleCanvas(root), shown);
    assert.equal(visibleCanvas({querySelectorAll: () => [hidden, picking, canvas({width: 0})]}), null);
  } finally { globalThis.getComputedStyle = prior; }
});

test('replay/export calls do not invoke fetch or inference', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = () => { assert.fail('Unexpected network call'); };
  try {
    const local = storage(); saveSession(local, graph(), view());
    assert.deepEqual(loadSession(local).view.answers, view().answers);
    await readSessionFile({size: 1, text: async () => stringifySession(graph(), view())});
    graphCsv(graph(), 'nodes'); graphCsv(graph(), 'edges'); clearSession(local);
  } finally { globalThis.fetch = previous; }
});

test('recipe is a distinct graph-omitted format with only structural view state', async () => {
  const source = await stringifyRecipe(graph(), view());
  const saved = JSON.parse(source);
  assert.equal(saved.format, 'netview-recipe');
  assert.equal(saved.version, 1);
  assert.deepEqual(Object.keys(saved).sort(), ['fingerprint', 'format', 'sourceKey', 'version', 'view']);
  assert.equal(saved.fingerprint.algorithm, 'SHA-256');
  assert.match(saved.fingerprint.value, /^[a-f0-9]{64}$/);
  assert.deepEqual(saved.view, {path: view().path, scope: 'ego', mode: 'force', frozen: true, labels: false, expanded: ['001']});
  for (const secret of ['Local graph', 'works with', 'Who?', 'Saved', 'bad()', 'line 1', 'forceX', 'attrs', 'rowSource']) assert.equal(source.includes(secret), false);
  const restored = await parseRecipe(source, graph());
  assert.deepEqual(restored.graph, graph());
  assert.deepEqual(restored.view, {...saved.view, answers: [], layout: null, relation: '', aiAllowed: false});
  assert.equal(restored.sourceKey, null);
  assert.throws(() => parseSession(source), error => error instanceof RecipeError && error.code === 'recipe');
  await assert.rejects(parseRecipe(stringifySession(graph(), view()), graph()), error => error instanceof RecipeError && error.code === 'invalid');
});

test('fingerprint uses WebCrypto SHA-256 with deterministic object and attribute key order', async () => {
  const value = {name: 'G', directed: false, nodes: [{id: '1', label: 'A', type: 'T', attrs: {z: 2, a: 'x'}}], edges: []};
  const canonical = '{"directed":false,"edges":[],"name":"G","nodes":[{"attrs":{"a":"x","z":2},"id":"1","label":"A","type":"T"}]}';
  assert.equal(await graphFingerprint(value), createHash('sha256').update(canonical).digest('hex'));
  const reordered = {edges: [], nodes: [{attrs: {a: 'x', z: 2}, type: 'T', label: 'A', id: '1'}], directed: false, name: 'G'};
  assert.equal(await graphFingerprint(value), await graphFingerprint(reordered));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const calls = [];
  try {
    Object.defineProperty(globalThis, 'crypto', {configurable: true, value: {subtle: {digest(algorithm, source) {
      calls.push(algorithm); return webcrypto.subtle.digest(algorithm, source);
    }}}});
    await graphFingerprint(value);
    assert.deepEqual(calls, ['SHA-256']);
  } finally { Object.defineProperty(globalThis, 'crypto', original); }
});

test('every data mutation, including row provenance and direction overrides, mismatches a local recipe', async () => {
  const source = await stringifyRecipe(graph(), view());
  for (const change of [value => { value.name = 'Other'; }, value => { value.directed = false; },
    value => { value.nodes[0].label = 'Changed'; }, value => { value.nodes[0].attrs.year = 2027; },
    value => { value.nodes[0].rowSource = 'edges'; }, value => { value.edges[0].weight = 99; },
    value => { value.edges[0].relation = 'other'; }, value => { value.edges[0].directed = true; },
    value => { value.edges[0].year = 2027; }, value => { value.edges[0].time = 'other'; },
    value => { value.edges.reverse(); }]) {
    const changed = graph(); change(changed);
    await assert.rejects(parseRecipe(source, changed), error => error instanceof RecipeError && error.code === 'mismatch');
  }
  await assert.rejects(parseRecipe(source), /does not match/);
});

test('built-in recipes resolve only fingerprint-verified canonical datasets, never source-key claims', async () => {
  for (const entry of catalog) {
    const recipe = await createRecipe(entry.graph, {...view(), path: [entry.graph.nodes[0].id], expanded: []});
    assert.equal(recipe.sourceKey, entry.key);
    assert.deepEqual((await parseRecipe(JSON.stringify(recipe))).graph, entry.graph);
    assert.equal((await parseRecipe(JSON.stringify(recipe), graph())).sourceKey, entry.key);
  }
  const local = await createRecipe(graph(), view()); local.sourceKey = 'lesmis';
  await assert.rejects(parseRecipe(JSON.stringify(local)), /does not match/);
  assert.equal((await parseRecipe(JSON.stringify(local), graph())).sourceKey, null);
  local.fingerprint.value = '0'.repeat(64);
  await assert.rejects(parseRecipe(JSON.stringify(local), graph()), /does not match/);
});

test('a Les Miserables recipe made before computed communities still opens the built-in', async () => {
  const entry = catalog.find(item => item.key === 'lesmis');
  const [legacy] = entry.legacyGraphs;
  assert.ok(legacy.nodes.every(node => node.type === 'Character'));
  const old = await createRecipe(legacy, {...view(), path: ['Valjean'], expanded: []});
  old.sourceKey = 'lesmis'; // what the recipe carried when it was made
  const restored = await parseRecipe(JSON.stringify(old));
  assert.deepEqual(restored.graph, entry.graph);
  assert.equal(restored.sourceKey, 'lesmis');
  old.sourceKey = 'karate';
  await assert.rejects(parseRecipe(JSON.stringify(old)), /does not match/);
});

test('recipe parser rejects added graph rows, free text, answers, layout, flags, and unknown fields', async () => {
  const original = await createRecipe(graph(), view());
  for (const change of [value => { value.graph = graph(); }, value => { value.url = 'https://example.invalid'; },
    value => { value.fingerprint.algorithm = 'MD5'; }, value => { value.fingerprint.value = 'invalid'; },
    value => { value.sourceKey = {key: 'lesmis'}; }, value => { value.version = 2; },
    value => { value.view.answers = view().answers; }, value => { value.view.layout = view().layout; },
    value => { value.view.relation = 'secret'; }, value => { value.view.aiAllowed = true; },
    value => { value.view.path = ['missing']; }, value => { value.view.path = []; },
    value => { value.view.expanded = ['001', '001']; }, value => { value.view.labels = 'true'; },
    value => { value.view.mode = 'fetch'; }, value => { value.view.path = ['x'.repeat(1025)]; }]) {
    const invalid = structuredClone(original); change(invalid);
    await assert.rejects(parseRecipe(JSON.stringify(invalid), graph()));
  }
  for (const source of ['null', '[]', '<script>bad()</script>', '{}']) await assert.rejects(parseRecipe(source, graph()));
});

test('recipe size checks happen before file reads and also cap serialized output', async () => {
  let read = false;
  await assert.rejects(readRecipeFile({size: MAX_RECIPE_BYTES + 1, text() { read = true; }}, graph()), /1 MiB/);
  assert.equal(read, false);
  await assert.rejects(parseRecipe('é'.repeat(MAX_RECIPE_BYTES / 2 + 1), graph()), /1 MiB/);
  await assert.rejects(readRecipeFile({size: 1, text: async () => 'x'.repeat(MAX_RECIPE_BYTES + 1)}, graph()), /1 MiB/);
  const source = await stringifyRecipe(graph(), view());
  assert.deepEqual((await readRecipeFile({size: source.length, text: async () => source}, graph())).graph, graph());
  const value = {name: 'Many IDs', directed: false, nodes: Array.from({length: 1100}, (_, i) =>
    ({id: String(i) + 'x'.repeat(1000), label: '', type: '', attrs: {}})), edges: []};
  await assert.rejects(stringifyRecipe(value, {...view(), path: [value.nodes[0].id], expanded: value.nodes.map(node => node.id)}), /1 MiB/);
});

test('recipe export/load never uses network or storage and fails without WebCrypto instead of falling back', async () => {
  const previousFetch = globalThis.fetch;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  globalThis.fetch = () => { assert.fail('Unexpected network call'); };
  try {
    const source = await stringifyRecipe(graph(), view());
    await parseRecipe(source, graph());
    await parseRecipe(await stringifyRecipe(catalog[0].graph, {...view(), path: [catalog[0].graph.nodes[0].id], expanded: []}));
    Object.defineProperty(globalThis, 'crypto', {configurable: true, value: undefined});
    await assert.rejects(stringifyRecipe(graph(), view()), error => error instanceof RecipeError && error.code === 'crypto');
    await assert.rejects(parseRecipe(source, graph()), error => error instanceof RecipeError && error.code === 'crypto');
  } finally {
    globalThis.fetch = previousFetch;
    Object.defineProperty(globalThis, 'crypto', original);
  }
});

test('Back history round-trips with the view, one entry per earlier step, unknown steps as null', () => {
  const step = {scope: 'ego', mode: 'circle', frozen: false, labels: true, expanded: ['__proto__'], relation: 'works with', camera: {x: 1, y: 2, k: 0.5}};
  const value = {...view(), history: [step, null]};
  assert.deepEqual(parseSession(stringifySession(graph(), value)).view.history, [step, null]);
  assert.equal(Object.hasOwn(createSession(graph(), view()).view, 'history'), false);
  for (const history of [[step, step, step], [{...step, scope: 'wide'}], [{...step, expanded: ['missing']}],
    [{...step, extra: 1}], [{...step, camera: {x: 0, y: 0, k: 0}}], [{...step, frozen: 'no'}], 'nope'])
    assert.throws(() => createSession(graph(), {...view(), history}));
});

test('CSV attribute cells read only own fields, never inherited object members', () => {
  const value = {name: 'G', directed: false, nodes: [
    {id: 'a', label: 'a', type: 't', attrs: {toString: 'own', valueOf: 'v'}},
    {id: 'b', label: 'b', type: 't', attrs: {}},
  ], edges: []};
  const lines = graphCsv(value, 'nodes').trim().split('\r\n');
  assert.equal(lines[2], '"b","b","t","","","",""');
});
