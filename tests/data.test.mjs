import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, ImportError, inferMapping, MAX_CSV_BYTES, MAX_CSV_COLUMNS, MAX_CSV_ROWS, parseCsv } from '../src/data.js';

function graph(nodes, edges, options = {}) {
  const nodeTable = parseCsv(nodes);
  const edgeTable = edges === undefined ? null : parseCsv(edges);
  return buildGraph({ nodeTable, edgeTable, nodeMapping: inferMapping(nodeTable.columns, 'nodes'),
    edgeMapping: edgeTable ? inferMapping(edgeTable.columns, 'edges') : {}, ...options });
}

test('parses BOM, CRLF, quoted commas, escaped quotes and multiline values as strings', () => {
  const table = parseCsv('\ufeffid,label,note\r\n001,"Doe, Jane","Said ""yes"""\r\n002,Name,"line 1\nline 2"\r\n');
  assert.deepEqual(table.columns, ['id', 'label', 'note']);
  assert.deepEqual(table.rows, [
    { row: 2, values: { id: '001', label: 'Doe, Jane', note: 'Said "yes"' } },
    { row: 3, values: { id: '002', label: 'Name', note: 'line 1\nline 2' } },
  ]);
});

test('blank records are skipped without losing human record numbers', () => {
  assert.deepEqual(parseCsv('id,label\na,A\n\nb,B\n,\nc,C\n').rows.map((record) => record.row), [2, 4, 6]);
});

test('single-column CSV and header-only CSV are valid tables', () => {
  assert.equal(parseCsv('id\n001\n002').rows[0].values.id, '001');
  assert.deepEqual(parseCsv('source,target\n').rows, []);
});

test('supports semicolon-delimited CSV', () => {
  assert.deepEqual(parseCsv('id;label\na;Alice\nb;Bob').columns, ['id', 'label']);
});

test('rejects empty files, unnamed and duplicate normalized headers', () => {
  for (const text of ['', '  \n', 'id,,type\na,b,c', 'id, id\na,b']) {
    assert.throws(() => parseCsv(text), ImportError);
  }
});

test('rejects malformed quotes and mismatched field counts with record numbers', () => {
  assert.throws(() => parseCsv('id,label\na,"unterminated'), /CSV record 2:/);
  assert.throws(() => parseCsv('id,label\na,A,extra'), /CSV record 2: expected 2 fields, found 3/);
  assert.throws(() => parseCsv('id,label\na'), /CSV record 2: expected 2 fields, found 1/);
});

test('enforces byte, record and column limits', () => {
  assert.throws(() => parseCsv('x'.repeat(MAX_CSV_BYTES + 1)), /5 MiB/);
  assert.throws(() => parseCsv('\u00e9'.repeat(MAX_CSV_BYTES / 2 + 1)), /5 MiB/);
  const rows = Array.from({ length: MAX_CSV_ROWS }, (_, index) => String(index));
  assert.equal(parseCsv(['id', ...rows].join('\n')).rows.length, MAX_CSV_ROWS);
  assert.throws(() => parseCsv(['id', ...rows, 'extra'].join('\n')), /10,000/);
  assert.throws(() => parseCsv(Array.from({ length: MAX_CSV_COLUMNS + 1 }, (_, index) => `c${index}`).join(',')), /100 columns/);
});

test('infers case-insensitive aliases and leaves unknown mappings unset', () => {
  assert.deepEqual(inferMapping(['Identifier', 'NAME', 'category'], 'nodes'), { id: 'Identifier', label: 'NAME', type: 'category' });
  assert.deepEqual(inferMapping(['from', 'to', 'relationship'], 'edges'), { source: 'from', target: 'to', relation: 'relationship' });
  assert.deepEqual(inferMapping(['custom'], 'nodes'), { id: '', label: '', type: '' });
});

test('builds the exact public graph shape with attributes and record provenance', () => {
  const result = graph('id,label,type,score\n001,Alice,Person,9\n002,Acme,Company,8',
    'source,target,relation\n001,002,works at', { name: ' Work ', directed: true });
  assert.deepEqual(result, {
    name: 'Work', directed: true,
    nodes: [
      { id: '001', label: 'Alice', type: 'Person', attrs: { score: '9' }, row: 2 },
      { id: '002', label: 'Acme', type: 'Company', attrs: { score: '8' }, row: 3 },
    ],
    edges: [{ source: '001', target: '002', relation: 'works at', row: 2 }],
  });
});

test('keeps parallel edge records, isolated nodes, and self-loops', () => {
  const result = graph('id,label\na,A\nb,B\nc,Isolated',
    'source,target\na,b\na,b\na,a');
  assert.deepEqual(result.nodes.map((node) => node.id), ['a', 'b', 'c']);
  assert.deepEqual(result.edges, [
    { source: 'a', target: 'b', relation: '', row: 2 },
    { source: 'a', target: 'b', relation: '', row: 3 },
    { source: 'a', target: 'a', relation: '', row: 4 },
  ]);
});

test('rejects duplicate node IDs after trimming and reports both CSV records', () => {
  for (const duplicate of ['a', ' a ']) {
    assert.throws(() => graph(`id,label\na,A\nb,B\n${duplicate},Second A`), (error) => {
      assert.ok(error instanceof ImportError);
      assert.deepEqual(error.issues, ['Nodes CSV record 4: duplicate id "a" (first seen at record 2).']);
      return true;
    });
  }
  assert.throws(() => graph('id\n__proto__\n__proto__'), /duplicate id "__proto__"/);
});

test('supports node-only imports and defaults optional labels, types and name', () => {
  assert.deepEqual(graph('id,label,type\n a , , ', undefined, { name: ' ' }), {
    name: 'Imported network', directed: false,
    nodes: [{ id: 'a', label: 'a', type: 'Unknown', attrs: {}, row: 2 }], edges: [],
  });
});

test('custom mappings work and the source tables stay unchanged', () => {
  const nodeTable = parseCsv('key,title,kind,extra\na,A,Person, raw ');
  const edgeTable = parseCsv('left,right,verb\na,a,knows');
  const before = structuredClone({ nodeTable, edgeTable });
  const result = buildGraph({ nodeTable, edgeTable, nodeMapping: { id: 'key', label: 'title', type: 'kind' },
    edgeMapping: { source: 'left', target: 'right', relation: 'verb' } });
  assert.equal(result.nodes[0].attrs.extra, ' raw ');
  assert.equal(result.edges[0].relation, 'knows');
  assert.deepEqual({ nodeTable, edgeTable }, before);
});

test('required and stale mappings are rejected', () => {
  assert.throws(() => buildGraph({}), /nodes CSV/);
  assert.throws(() => graph('custom\na'), /Map the nodes id/);
  assert.throws(() => graph('id\na', 'unknown,target\na,a'), /Map the edges source/);
  assert.throws(() => graph('id\na', undefined, { nodeMapping: { id: 'absent' } }), /does not exist/);
  assert.throws(() => graph('id\na', undefined, { nodeMapping: { id: 'id', label: 'absent' } }), /does not exist/);
  assert.throws(() => graph('id\n'), /at least one/);
});

test('reports empty IDs and endpoints and rejects dangling edges atomically', () => {
  assert.throws(() => graph('id,label\n,A'), /Nodes CSV record 2: id is empty/);
  assert.throws(() => graph('id\na', 'source,target\n,a'), /Edges CSV record 2: source is empty/);
  assert.throws(() => graph('id\na', 'source,target\na,'), /Edges CSV record 2: target is empty/);
  assert.throws(() => graph('id\na', 'source,target\na,a\na,missing'), /Edges CSV record 3: target "missing"/);
  assert.throws(() => graph('id\na', 'source,target\nmissing,a'), /source "missing"/);
});

test('limits reported validation issues to 20', () => {
  assert.throws(() => graph('id\na', `source,target\n${'x,y\n'.repeat(30)}`), (error) => {
    assert.equal(error.issues.length, 20);
    return true;
  });
});

test('HTML-looking values and prototype-like keys stay inert text and own attributes', () => {
  const result = graph('id,label,__proto__,constructor\n__proto__,<img src=x onerror=alert(1)>,literal,own',
    'source,target,relation\n__proto__,__proto__,<script>alert(1)</script>');
  assert.equal(result.nodes[0].label, '<img src=x onerror=alert(1)>');
  assert.equal(result.nodes[0].attrs.__proto__, 'literal');
  assert.equal(result.nodes[0].attrs.constructor, 'own');
  assert.equal(result.edges[0].relation, '<script>alert(1)</script>');
  assert.equal(Object.getPrototypeOf(result.nodes[0].attrs), Object.prototype);
  assert.equal({}.polluted, undefined);
});
