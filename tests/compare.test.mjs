import test from 'node:test';
import assert from 'node:assert/strict';
import { compareNeighborhoods, comparisonState, hasDirectedEdge, MAX_PATHS_PER_NODE } from '../src/compare.js';
import { supply, citations } from '../src/datasets/synthetic.js';

const ids = result => Object.fromEntries(Object.entries(result.groups).map(([key, entries]) => [key, entries.map(entry => entry.node.id)]));
const compare = options => compareNeighborhoods(supply, 'atlas', 'beacon', options);
const fixture = (edges, directed = true) => ({
  name: 'Test', directed,
  nodes: ['a', 'b', 'x', 'y', 'z'].map((id, index) => ({ id, label: id, attrs: {}, row: index + 2 })),
  edges: edges.map(([source, target], index) => ({ source, target, relation: 'test', row: index + 2 })),
});

test('one-hop upstream partitions observed suppliers, not customers', () => {
  assert.deepEqual(ids(compare()), { aOnly: ['cobalt'], common: ['delta'], bOnly: ['echo'] });
});

test('up to two hops includes direct neighbors and reveals the indirect common supplier', () => {
  const result = compare({ hops: 2 });
  assert.deepEqual(ids(result), { aOnly: ['cobalt', 'glint'], common: ['delta', 'forge', 'ion'], bOnly: ['echo', 'helix'] });
  const forge = result.groups.common.find(entry => entry.node.id === 'forge');
  assert.deepEqual(forge.aPaths[0].nodes, ['forge', 'cobalt', 'atlas']);
  assert.deepEqual(forge.aPaths[0].edges.map(edge => edge.row), [6, 2]);
  assert.deepEqual(forge.bPaths[0].nodes, ['forge', 'echo', 'beacon']);
  assert.deepEqual(forge.bPaths[0].edges.map(edge => edge.row), [7, 5]);
});

test('downstream direction follows customers, with bounded two-hop service reach', () => {
  assert.deepEqual(ids(compare({ direction: 'downstream' })), { aOnly: ['fleet'], common: ['north'], bOnly: ['outlet'] });
  const result = compare({ direction: 'downstream', hops: 2 });
  assert.deepEqual(ids(result), { aOnly: ['fleet'], common: ['north', 'repair'], bOnly: ['outlet'] });
  const repair = result.groups.common.find(entry => entry.node.id === 'repair');
  assert.deepEqual(repair.aPaths[0].nodes, ['atlas', 'north', 'repair']);
  assert.deepEqual(repair.aPaths[0].edges.map(edge => edge.row), [11, 15]);
});

test('every supplied proof is composed of the exact observed, oriented edge records', () => {
  for (const graph of [supply, citations]) {
    const before = structuredClone(graph);
    for (const direction of ['upstream', 'downstream']) {
      for (const a of graph.nodes) for (const b of graph.nodes) {
        if (a === b) continue;
        const result = compareNeighborhoods(graph, a.id, b.id, { direction, hops: 2 });
        const seen = new Set();
        for (const [group, entries] of Object.entries(result.groups)) for (const entry of entries) {
          assert.ok(!seen.has(entry.node.id));
          seen.add(entry.node.id);
          assert.ok(![a.id, b.id].includes(entry.node.id));
          assert.equal(Boolean(entry.aPaths.length), group !== 'bOnly');
          assert.equal(Boolean(entry.bPaths.length), group !== 'aOnly');
          for (const [center, paths] of [[a.id, entry.aPaths], [b.id, entry.bPaths]]) for (const path of paths) {
            assert.ok(path.edges.length >= 1 && path.edges.length <= 2);
            assert.equal(new Set(path.nodes).size, path.nodes.length);
            assert.equal(path.nodes.length, path.edges.length + 1);
            assert.equal(path.nodes[direction === 'upstream' ? 0 : path.nodes.length - 1], entry.node.id);
            assert.equal(path.nodes[direction === 'upstream' ? path.nodes.length - 1 : 0], center);
            path.edges.forEach((edge, index) => {
              assert.ok(graph.edges.includes(edge));
              assert.equal(edge.source, path.nodes[index]);
              assert.equal(edge.target, path.nodes[index + 1]);
            });
          }
        }
      }
    }
    assert.deepEqual(graph, before);
  }
});

test('preserves direct, alternative and parallel-edge paths instead of inventing shortest-path evidence', () => {
  const graph = fixture([['x', 'a'], ['x', 'a'], ['x', 'y'], ['y', 'a'], ['x', 'z'], ['z', 'a'], ['x', 'b']]);
  const result = compareNeighborhoods(graph, 'a', 'b', { hops: 2 });
  const x = result.groups.common.find(entry => entry.node.id === 'x');
  assert.deepEqual(x.aPaths.map(path => path.edges.map(edge => edge.row)), [[2], [3], [4, 5], [6, 7]]);
  assert.deepEqual(x.bPaths.map(path => path.edges.map(edge => edge.row)), [[8]]);
});

test('cycles, self-links and focal-to-focal links never return the centers as neighbors', () => {
  const graph = fixture([['a', 'b'], ['b', 'a'], ['x', 'a'], ['a', 'x'], ['x', 'x'], ['y', 'x'], ['z', 'y']]);
  const result = compareNeighborhoods(graph, 'a', 'b', { hops: 2 });
  assert.deepEqual(ids(result), { aOnly: ['y'], common: ['x'], bOnly: [] });
  assert.ok(!Object.values(result.groups).flat().some(entry => entry.node.id === 'z'));
});

test('undirected graphs use either endpoint and preserve original records', () => {
  const graph = fixture([['a', 'x'], ['x', 'y'], ['b', 'y']], false);
  const up = compareNeighborhoods(graph, 'a', 'b', { hops: 2 });
  const down = compareNeighborhoods(graph, 'a', 'b', { direction: 'downstream', hops: 2 });
  assert.deepEqual(up, down);
  assert.equal(up.direction, 'undirected');
  assert.deepEqual(ids(up), { aOnly: [], common: ['x', 'y'], bOnly: [] });
});

test('swapping centers swaps exclusives without changing common membership', () => {
  const forward = ids(compare({ hops: 2 }));
  const reverse = ids(compareNeighborhoods(supply, 'beacon', 'atlas', { hops: 2 }));
  assert.deepEqual(reverse, { aOnly: forward.bOnly, common: forward.common, bOnly: forward.aOnly });
});

test('empty neighborhoods remain empty and invalid choices fail explicitly', () => {
  const graph = fixture([]);
  assert.deepEqual(ids(compareNeighborhoods(graph, 'a', 'b')), { aOnly: [], common: [], bOnly: [] });
  for (const options of [{ hops: 0 }, { hops: 3 }, { hops: '2' }, { direction: 'both' }]) {
    assert.throws(() => compareNeighborhoods(graph, 'a', 'b', options), RangeError);
  }
  assert.throws(() => compareNeighborhoods(graph, 'a', 'a'), RangeError);
  assert.throws(() => compareNeighborhoods(graph, 'a', 'missing'), RangeError);
});

test('each edge keeps its own direction over the graph default', () => {
  // Undirected default with one explicit arrow B -> X.
  const g = { name: 'Mixed', directed: false, nodes: ['A', 'B', 'X', 'Y'].map(id => ({ id, label: id, type: 't', attrs: {} })),
    edges: [
      { source: 'X', target: 'A', relation: 'r', row: 2 },
      { source: 'B', target: 'X', relation: 'r', row: 3, directed: true },
      { source: 'Y', target: 'B', relation: 'r', row: 4 },
    ] };
  const up = compareNeighborhoods(g, 'A', 'B', { direction: 'upstream' });
  assert.equal(up.direction, 'upstream');
  // A reaches X through an undirected edge; B -> X points away from B, so X is not upstream of B.
  assert.deepEqual(up.groups.aOnly.map(r => r.node.id), ['X']);
  assert.deepEqual(up.groups.bOnly.map(r => r.node.id), ['Y']);
  const down = compareNeighborhoods(g, 'A', 'B', { direction: 'downstream' });
  assert.deepEqual(down.groups.common.map(r => r.node.id), ['X']);
  // Directed default with one explicitly undirected edge is traversable both ways.
  const h = { ...g, directed: true, edges: [{ source: 'A', target: 'Y', relation: 'r', row: 2, directed: false },
    { source: 'Y', target: 'B', relation: 'r', row: 3 }] };
  assert.deepEqual(compareNeighborhoods(h, 'A', 'B', { direction: 'upstream' }).groups.common.map(r => r.node.id), ['Y']);
  assert.deepEqual(compareNeighborhoods(h, 'A', 'B', { direction: 'downstream' }).groups.aOnly.map(r => r.node.id), ['Y']);
});

test('an edgeless graph keeps its declared direction', () => {
  assert.equal(hasDirectedEdge({ directed: true, nodes: [{ id: 'a' }], edges: [] }), true);
  assert.equal(hasDirectedEdge({ directed: false, nodes: [{ id: 'a' }], edges: [] }), false);
  assert.equal(hasDirectedEdge({ directed: true, nodes: [], edges: [{ source: 'a', target: 'b', directed: false }] }), false);
});

test('two-hop proof paths are capped per node, shortest first, with the full count kept', () => {
  const vias = Array.from({ length: 50 }, (_, i) => 'v' + i);
  const graph = { name: 'Hub', directed: false,
    nodes: ['a', 'b', 'x', ...vias].map(id => ({ id, label: id, attrs: {} })),
    edges: [...vias.flatMap(v => [{ source: 'a', target: v }, { source: v, target: 'x' }]), { source: 'a', target: 'x' }]
      .map((edge, index) => ({ ...edge, relation: 'r', row: index + 2 })) };
  const x = compareNeighborhoods(graph, 'a', 'b', { hops: 2 }).groups.aOnly.find(entry => entry.node.id === 'x');
  assert.equal(x.aPaths.length, MAX_PATHS_PER_NODE);
  assert.equal(x.aTotal, 51);
  assert.equal(Math.min(...x.aPaths.map(path => path.edges.length)), 1);
});

test('a saved comparison is kept while it fits the graph and falls back to defaults otherwise', () => {
  const saved = { a: 'beacon', b: 'atlas', direction: 'downstream', hops: 2 };
  assert.deepEqual(comparisonState(supply, saved), saved);
  const fallback = { a: supply.nodes[0].id, b: supply.nodes[1].id, direction: 'upstream', hops: 1 };
  for (const bad of [null, { ...saved, a: 'missing' }, { ...saved, b: 'beacon' }, { ...saved, hops: 3 }, { ...saved, direction: 'sideways' }])
    assert.deepEqual(comparisonState(supply, bad), fallback);
});
