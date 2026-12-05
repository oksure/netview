import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, ImportError, inferMapping, MAX_CSV_BYTES, MAX_CSV_COLUMNS, MAX_CSV_ROWS, parseCsv, parseEdgeDirection } from '../src/data.js';

function graph(nodes, edges, options = {}) {
  const nodeTable = nodes === undefined ? null : parseCsv(nodes);
  const edgeTable = edges === undefined ? null : parseCsv(edges);
  return buildGraph({ nodeTable, edgeTable, nodeMapping: nodeTable ? inferMapping(nodeTable.columns, 'nodes') : {},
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
  assert.deepEqual(inferMapping(['from', 'to', 'relationship'], 'edges'), {
    source: 'from', target: 'to', relation: 'relationship', weight: '', year: '', time: '', directed: '',
  });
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

test('derives edge-only nodes in first-seen order without coercing endpoint IDs', () => {
  const result = graph(undefined, 'source,target,relation\n 001 ,1,knows\n1,001,knows\n__proto__,__proto__,self\n1e3,1000,tie',
    { directed: true });
  assert.equal(result.directed, true);
  assert.deepEqual(result.nodes, [
    { id: '001', label: '001', type: 'Unknown', attrs: {}, row: 2, rowSource: 'edges' },
    { id: '1', label: '1', type: 'Unknown', attrs: {}, row: 2, rowSource: 'edges' },
    { id: '__proto__', label: '__proto__', type: 'Unknown', attrs: {}, row: 4, rowSource: 'edges' },
    { id: '1e3', label: '1e3', type: 'Unknown', attrs: {}, row: 5, rowSource: 'edges' },
    { id: '1000', label: '1000', type: 'Unknown', attrs: {}, row: 5, rowSource: 'edges' },
  ]);
  assert.equal(result.edges.length, 4);
  assert.equal(result.edges[0].source, '001');
  assert.equal(result.edges[2].source, '__proto__');
});

test('edge-only imports validate endpoints, mappings and nonempty data', () => {
  assert.throws(() => graph(undefined, 'source,target\n'), /at least one/);
  assert.throws(() => graph(undefined, 'source,target\n,001'), /record 2: source is empty/);
  assert.throws(() => graph(undefined, 'source,target\n001,'), /record 2: target is empty/);
  assert.throws(() => graph(undefined, 'left,right\na,b'), /Map the edges source/);
  assert.throws(() => graph(undefined, 'source,target\na,b', { edgeMapping: { source: 'source', target: 'missing' } }), /does not exist/);
  assert.throws(() => graph('id\na', 'source,target\na,b'), /not in the nodes CSV/);
  assert.throws(() => graph('id\n', 'source,target\na,b'), /nodes CSV needs at least one/);
});

test('edge-derived provenance never marks nodes supplied by a node CSV', () => {
  for (const edges of [undefined, 'source,target\n001,002']) {
    const result = graph('id,label,rowSource\n001,A,custom\n002,B,node-metadata', edges);
    assert.ok(result.nodes.every((node) => !Object.hasOwn(node, 'rowSource')));
    assert.deepEqual(result.nodes.map((node) => node.row), [2, 3]);
    assert.deepEqual(result.nodes.map((node) => node.attrs.rowSource), ['custom', 'node-metadata']);
  }
});

test('infers explicit numeric and temporal aliases without using node IDs as measurements', () => {
  assert.deepEqual(inferMapping(['SOURCE', 'TARGET', 'Weight', 'YEAR', 'Timestamp'], 'edges'), {
    source: 'SOURCE', target: 'TARGET', relation: '', weight: 'Weight', year: 'YEAR', time: 'Timestamp', directed: '',
  });
  assert.deepEqual(inferMapping(['source', 'target', 'id'], 'edges'), {
    source: 'source', target: 'target', relation: '', weight: '', year: '', time: '', directed: '',
  });
});

test('preserves raw edge attributes and exposes mapped weight, year and time', () => {
  const result = graph('id\n001\n002',
    'source,target,relation,weight,year,time,note,directed,__proto__,constructor\n001,002,knows, 2.50 ,2020,2020-03-04, raw ,false,literal,own');
  assert.deepEqual(result.edges[0], {
    source: '001', target: '002', relation: 'knows', row: 2, weight: 2.5, year: 2020, time: '2020-03-04',
    attrs: { weight: ' 2.50 ', year: '2020', time: '2020-03-04', note: ' raw ', directed: 'false',
      ['__proto__']: 'literal', constructor: 'own' },
  });
  assert.equal(Object.getPrototypeOf(result.edges[0].attrs), Object.prototype);
  assert.equal(result.directed, false);
  assert.equal(result.edges[0].directed, undefined);
  assert.equal({}.polluted, undefined);
});

test('custom metadata mappings do not mutate tables or coerce IDs, including shared mappings', () => {
  const edgeTable = parseCsv('left,right,amount,when,observed,extra\n001,002,3e1,02024, 2024-05-06 ,data');
  const before = structuredClone(edgeTable);
  const result = buildGraph({ edgeTable,
    edgeMapping: { source: 'left', target: 'right', weight: 'amount', year: 'when', time: 'observed' } });
  assert.equal(result.edges[0].source, '001');
  assert.equal(result.edges[0].target, '002');
  assert.equal(result.edges[0].weight, 30);
  assert.equal(result.edges[0].year, 2024);
  assert.equal(result.edges[0].time, '2024-05-06');
  assert.equal(result.edges[0].attrs.when, '02024');
  assert.equal(result.edges[0].attrs.observed, ' 2024-05-06 ');
  assert.deepEqual(edgeTable, before);
  const shared = buildGraph({ edgeTable, edgeMapping: { source: 'left', target: 'right', weight: 'left', year: 'right' } });
  assert.equal(shared.edges[0].source, '001');
  assert.equal(shared.edges[0].target, '002');
  assert.equal(shared.edges[0].weight, 1);
  assert.equal(shared.edges[0].year, 2);
});

test('blank measurements remain absent, zero is preserved, and unmapped metadata stays raw', () => {
  const result = graph(undefined, 'source,target,weight,year,time\n001,002, , ,\n002,001,0,0, 0 ');
  assert.equal(result.edges[0].weight, undefined);
  assert.equal(result.edges[0].year, undefined);
  assert.equal(result.edges[0].time, undefined);
  assert.equal(result.edges[1].weight, 0);
  assert.equal(result.edges[1].year, 0);
  assert.equal(result.edges[1].time, '0');
  const raw = graph(undefined, 'source,target,weight,year,time\na,b,heavy,ancient,yesterday',
    { edgeMapping: { source: 'source', target: 'target' } });
  assert.deepEqual(raw.edges[0].attrs, { weight: 'heavy', year: 'ancient', time: 'yesterday' });
  assert.equal(raw.edges[0].weight, undefined);
});

test('invalid numeric metadata is rejected atomically with CSV record provenance', () => {
  for (const weight of ['heavy', 'NaN', 'Infinity', '1e999', '0x10']) {
    assert.throws(() => graph(undefined, `source,target,weight\na,b,1\nb,c,${weight}`), /record 3: weight must be a finite number/);
  }
  for (const year of ['2024-01-01', '2024.5', 'Infinity', '9007199254740992']) {
    assert.throws(() => graph(undefined, `source,target,year\na,b,${year}`), /record 2: year must be a safe integer/);
  }
  for (const field of ['weight', 'year', 'time']) {
    assert.throws(() => graph(undefined, 'source,target\na,b',
      { edgeMapping: { source: 'source', target: 'target', [field]: 'missing' } }), /does not exist/);
  }
});

test('edge-only imports retain every parallel edge, reverse edge and self-loop', () => {
  const result = graph(undefined, 'source,target,weight\na,b,1\na,b,2\nb,a,3\na,a,4');
  assert.deepEqual(result.nodes.map((node) => node.id), ['a', 'b']);
  assert.deepEqual(result.edges.map((edge) => [edge.source, edge.target, edge.weight, edge.row]), [
    ['a', 'b', 1, 2], ['a', 'b', 2, 3], ['b', 'a', 3, 4], ['a', 'a', 4, 5],
  ]);
});

test('direction is never inferred from a header or raw attribute', () => {
  const columns = ['source', 'target', 'directed', 'direction', '엣지 방향'];
  assert.equal(inferMapping(columns, 'edges').directed, '');
  for (const directed of [false, true]) {
    const result = graph(undefined, 'source,target,directed,direction\n001,002,false,invalid', { directed });
    assert.equal(result.directed, directed);
    assert.equal(Object.hasOwn(result.edges[0], 'directed'), false);
    assert.deepEqual(result.edges[0].attrs, { directed: 'false', direction: 'invalid' });
  }
});

test('direction tokens support explicit English and Korean booleans, not truthy coercion', () => {
  for (const raw of ['true', 'TRUE', ' Directed ', '참', '유향', '방향', '방향 있음', '방향있음']) {
    assert.equal(parseEdgeDirection(raw), true, raw);
  }
  for (const raw of ['false', 'FALSE', ' Undirected ', '거짓', '무향', '무방향', '방향 없음', '방향없음']) {
    assert.equal(parseEdgeDirection(raw), false, raw);
  }
  for (const raw of ['', ' \t ', null, undefined]) assert.equal(parseEdgeDirection(raw), undefined);
  for (const raw of ['yes', 'no', '1', '0', 'bidirectional', '양방향', '<script>', '__proto__']) {
    assert.equal(parseEdgeDirection(raw), null, raw);
  }
});

test('explicit direction mapping retains false overrides, blank inheritance and raw metadata', () => {
  const edgeTable = parseCsv('left,right,mode,weight,year,time\n001,002, true ,2.5,2024,2024-01-01\n002,001,무방향,0,2023,2023-01-01\n001,001, ,1,2022,2022-01-01');
  const before = structuredClone(edgeTable);
  for (const directed of [false, true]) {
    const result = buildGraph({ directed, edgeTable, edgeMapping: {
      source: 'left', target: 'right', directed: 'mode', weight: 'weight', year: 'year', time: 'time',
    } });
    assert.equal(result.directed, directed);
    assert.deepEqual(result.nodes.map((node) => node.id), ['001', '002']);
    assert.deepEqual(result.edges.map((edge) => edge.directed), [true, false, undefined]);
    assert.deepEqual(result.edges.map((edge) => edge.directed ?? result.directed), [true, false, directed]);
    assert.equal(Object.hasOwn(result.edges[2], 'directed'), false);
    assert.deepEqual(result.edges[0].attrs, { mode: ' true ', weight: '2.5', year: '2024', time: '2024-01-01' });
    assert.equal(result.edges[1].attrs.mode, '무방향');
    assert.equal(result.edges[2].attrs.mode, ' ');
    assert.equal(result.edges[0].weight, 2.5);
    assert.equal(result.edges[0].year, 2024);
    assert.equal(result.edges[0].time, '2024-01-01');
    assert.deepEqual(result.edges.map((edge) => edge.row), [2, 3, 4]);
  }
  assert.deepEqual(edgeTable, before);
});

test('explicit direction mapping also works with two files and overlapping attribute names', () => {
  const result = graph('id,label\n001,A\n002,B', 'source,target,directed,__proto__\n001,002,FALSE,literal', {
    directed: true, edgeMapping: { source: 'source', target: 'target', directed: 'directed' },
  });
  assert.equal(result.directed, true);
  assert.equal(result.edges[0].directed, false);
  assert.equal(result.edges[0].attrs.directed, 'FALSE');
  assert.equal(result.edges[0].attrs.__proto__, 'literal');
  assert.equal(Object.getPrototypeOf(result.edges[0].attrs), Object.prototype);
  assert.equal(result.nodes[0].label, 'A');
});

test('invalid explicitly mapped direction rejects the entire import with bounded record errors', () => {
  const options = { edgeMapping: { source: 'source', target: 'target', directed: 'mode' } };
  for (const mode of ['yes', 'no', '1', '0', 'null', 'sometimes', '양방향']) {
    assert.throws(() => graph(undefined, `source,target,mode\n001,002,true\n002,001,${mode}`, options), (error) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.issues.length, 1);
      assert.match(error.issues[0], /^Edges CSV record 3: directed must be/);
      return true;
    });
  }
  assert.throws(() => graph(undefined, 'source,target,mode\n' + '001,002,invalid\n'.repeat(30), options), (error) => {
    assert.equal(error.issues.length, 20);
    return true;
  });
  assert.throws(() => graph(undefined, 'source,target\n001,002', options), /edges directed column does not exist/);
});
