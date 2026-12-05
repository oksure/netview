import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import defaultGraph, { catalog } from '../src/datasets.js';
import orbit from '../src/sample.js';
import lesmis from '../src/datasets/lesmis.js';
import karate from '../src/datasets/karate.js';
import davis from '../src/datasets/davis.js';
import { indexGraph, inquire } from '../src/inquiry.js';

const snapshots = { lesmis, karate, davis };
const counts = { lesmis: [77, 254], karate: [34, 78], davis: [32, 89], orbit: [16, 22] };
const byKey = key => catalog.find(entry => entry.key === key).graph;
const edgeBetween = (graph, a, b) => graph.edges.find(edge =>
  (edge.source === a && edge.target === b) || (edge.source === b && edge.target === a));

test('catalog has stable unique keys, provenance and Les Miserables as the default', () => {
  assert.deepEqual(catalog.map(entry => entry.key), ['lesmis', 'karate', 'davis', 'orbit']);
  assert.equal(defaultGraph, byKey('lesmis'));
  for (const entry of catalog) {
    assert.deepEqual(Object.keys(entry).sort(), ['graph', 'key', 'source', 'url']);
    assert.ok(entry.source.length > 0);
    const url = new URL(entry.url, 'https://example.invalid/');
    assert.equal(url.protocol, 'https:');
    if (entry.key !== 'orbit') {
      assert.match(entry.source, /^NetworkX 3\.5:/);
      assert.match(entry.url, /^https:\/\/github\.com\/networkx\/networkx\/blob\/networkx-3\.5\/networkx\/generators\/social\.py#L\d+-L\d+$/);
    }
  }
});

test('snapshots match whole-record SHA-256 digests from installed NetworkX 3.5', () => {
  const expected = {
    lesmis: '86557ced8004e9bf09c57f4e9d58c9f3a4cf7a3c029c70adf2db471893e05f04',
    karate: '249c4e56241cddb0bd3b2d39db051c5e3f25ab81311a8ad9365df9d1d54cb0ab',
    davis: 'cb0e8eb87f01bac9540cec4861722ae315e932d3e33fc63dce23710709c4af18',
  };
  for (const [key, data] of Object.entries(snapshots)) {
    assert.equal(createHash('sha256').update(JSON.stringify(data)).digest('hex'), expected[key], key);
  }
});

for (const { key, graph } of catalog) {
  test(`${key} satisfies the current graph contract without dangling or duplicate records`, () => {
    assert.deepEqual(Object.keys(graph).sort(), ['directed', 'edges', 'name', 'nodes']);
    assert.equal(typeof graph.name, 'string');
    assert.ok(graph.name.length > 0);
    assert.equal(graph.directed, key === 'orbit');
    assert.deepEqual([graph.nodes.length, graph.edges.length], counts[key]);
    const ids = new Set(graph.nodes.map(node => node.id));
    assert.equal(ids.size, graph.nodes.length);
    for (const [index, node] of graph.nodes.entries()) {
      assert.deepEqual(Object.keys(node).sort(), ['attrs', 'id', 'label', 'row', 'type']);
      for (const field of ['id', 'label', 'type']) {
        assert.equal(typeof node[field], 'string');
        assert.ok(node[field].length > 0);
      }
      assert.equal(node.row, index + 2);
      assert.equal(Object.getPrototypeOf(node.attrs), Object.prototype);
    }
    const pairs = new Set();
    for (const [index, edge] of graph.edges.entries()) {
      const weighted = key === 'lesmis' || key === 'karate';
      assert.deepEqual(Object.keys(edge).sort(), weighted
        ? ['relation', 'row', 'source', 'target', 'weight'] : ['relation', 'row', 'source', 'target']);
      assert.ok(ids.has(edge.source));
      assert.ok(ids.has(edge.target));
      assert.notEqual(edge.source, edge.target);
      assert.equal(typeof edge.relation, 'string');
      assert.ok(edge.relation.length > 0);
      assert.equal(edge.row, index + 2);
      if (weighted) assert.ok(Number.isInteger(edge.weight) && edge.weight > 0);
      const pair = graph.directed ? [edge.source, edge.target] : [edge.source, edge.target].sort();
      pairs.add(JSON.stringify(pair));
    }
    assert.equal(pairs.size, graph.edges.length);
  });

  test(`${key} can be indexed and queried without mutating catalog records`, () => {
    const before = structuredClone(graph);
    const index = indexGraph(graph);
    for (const node of graph.nodes) {
      assert.equal(index.nodes.get(node.id), node);
      assert.ok(index.adjacent.get(node.id).length > 0);
      for (const operation of ['attributes', 'neighbors', 'relations', 'twohop', 'incoming', 'outgoing']) {
        const answer = inquire(index, node.id, operation);
        assert.equal(typeof answer.title, 'string');
        assert.equal(typeof answer.body, 'string');
        assert.ok(Array.isArray(answer.refs));
      }
    }
    assert.deepEqual(graph, before);
  });
}

test('adaptation preserves all original node attributes, edge order, endpoints and weights', () => {
  for (const [key, data] of Object.entries(snapshots)) {
    const graph = byKey(key);
    assert.deepEqual(graph.nodes.map(node => [node.id, node.attrs]),
      data.nodes.map(([id, attrs]) => [String(id), attrs]));
    graph.nodes.forEach((node, index) => assert.notEqual(node.attrs, data.nodes[index][1]));
    assert.deepEqual(graph.edges.map(edge => [edge.source, edge.target, 'weight' in edge ? { weight: edge.weight } : {}]),
      data.edges.map(([source, target, attrs]) => [String(source), String(target), attrs]));
  }
});

test('Les Miserables preserves names and weights without inventing communities', () => {
  const graph = byKey('lesmis');
  assert.equal(graph.name, 'Les Mis\u00e9rables');
  for (const node of graph.nodes) {
    assert.equal(node.label, node.id);
    assert.equal(node.type, 'Character');
    assert.deepEqual(node.attrs, {});
  }
  assert.ok(graph.edges.every(edge => edge.relation === 'coappearance'));
  assert.equal(edgeBetween(graph, 'Valjean', 'Cosette').weight, 31);
  assert.equal(edgeBetween(graph, 'Napoleon', 'Myriel').weight, 1);
  assert.equal(graph.edges.reduce((sum, edge) => sum + edge.weight, 0), 820);
});

test('karate uses NetworkX zero-based member IDs, documented club affiliations and context weights', () => {
  const graph = byKey('karate');
  assert.deepEqual(graph.nodes.map(node => node.id), Array.from({ length: 34 }, (_, index) => String(index)));
  assert.deepEqual(graph.nodes.filter(node => node.type === 'Mr. Hi').map(node => node.id),
    ['0', '1', '2', '3', '4', '5', '6', '7', '8', '10', '11', '12', '13', '16', '17', '19', '21']);
  assert.equal(graph.nodes.filter(node => node.type === 'Officer').length, 17);
  for (const node of graph.nodes) {
    assert.equal(node.label, node.id);
    assert.deepEqual(node.attrs, { club: node.type });
  }
  assert.equal(graph.nodes.find(node => node.id === '9').attrs.club, 'Officer');
  assert.ok(graph.edges.every(edge => edge.relation === 'interaction'));
  assert.equal(edgeBetween(graph, '0', '1').weight, 4);
  assert.equal(edgeBetween(graph, '25', '31').weight, 7);
  assert.equal(graph.edges.reduce((sum, edge) => sum + edge.weight, 0), 231);
});

test('Davis retains 18 women, 14 events and only unweighted cross-partition attendance edges', () => {
  const graph = byKey('davis');
  assert.equal(graph.nodes.filter(node => node.type === 'Woman').length, 18);
  assert.equal(graph.nodes.filter(node => node.type === 'Event').length, 14);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  assert.deepEqual(graph.nodes.filter(node => node.type === 'Event').map(node => node.id),
    Array.from({ length: 14 }, (_, index) => `E${index + 1}`));
  for (const node of graph.nodes) {
    assert.equal(node.label, node.id);
    assert.deepEqual(node.attrs, { bipartite: node.type === 'Woman' ? 0 : 1 });
  }
  for (const edge of graph.edges) {
    assert.equal(nodes.get(edge.source).type, 'Woman');
    assert.equal(nodes.get(edge.target).type, 'Event');
    assert.equal(edge.relation, 'attendance');
    assert.equal('weight' in edge, false);
  }
  assert.ok(edgeBetween(graph, 'Evelyn Jefferson', 'E1'));
  assert.equal(edgeBetween(graph, 'Evelyn Jefferson', 'E7'), undefined);
  assert.ok(edgeBetween(graph, 'Flora Price', 'E11'));
});

test('Orbit is the unchanged existing fictional sample, not a converted classic graph', () => {
  assert.equal(byKey('orbit'), orbit);
  assert.equal(orbit.name, 'Orbit Sessions');
  assert.equal(catalog.find(entry => entry.key === 'orbit').url, './src/sample.js');
  assert.match(catalog.find(entry => entry.key === 'orbit').source, /fictional/);
});
