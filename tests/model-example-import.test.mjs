import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesModelGraph, parsePredictions, predictionsCsv } from '../src/datasets/model-example-import.js';

const graph = (ids, edges, directed = false) => ({ name: 'G', directed,
  nodes: ids.map(id => ({ id, label: id, type: 't', attrs: {} })),
  edges: edges.map(([source, target, edgeDirected]) => ({ source, target, relation: 'r', ...(edgeDirected === undefined ? {} : { directed: edgeDirected }) })) });

test('formula-escaped IDs and run IDs round-trip through export and import', () => {
  const ids = ['-a', '=b', '+c', '@d', "'e", "'=f", 'plain'];
  const predictions = ids.slice(1).map(target => ({ source: '-a', target, score_1layer: -0.5, score_2layer: 1.25, evaluation_label: null }));
  const csv = predictionsCsv(predictions, '=run');
  assert.match(csv, /'-a/);
  assert.deepEqual(parsePredictions(csv, graph(ids, [])), { runId: '=run', predictions });
});

test('per-edge direction overrides count when matching the model graph and observed pairs', () => {
  const expected = graph(['a', 'b', 'c'], [['b', 'a'], ['b', 'c']]);
  assert.ok(matchesModelGraph(graph(['a', 'b', 'c'], [['a', 'b'], ['c', 'b']]), expected));
  assert.ok(!matchesModelGraph(graph(['a', 'b', 'c'], [['a', 'b', true], ['b', 'c']]), expected));
  const row = (source, target) => `source,target,score_1layer,score_2layer,run_id\n${source},${target},0.1,0.2,r\n`;
  const mixed = graph(['a', 'b', 'c'], [['a', 'b', false], ['b', 'c']], true);
  assert.throws(() => parsePredictions(row('b', 'a'), mixed), /already an observed/);
  assert.equal(parsePredictions(row('c', 'b'), mixed).predictions.length, 1);
  assert.throws(() => parsePredictions(row('a', 'b'), graph(['a', 'b'], [['b', 'a', true]])), /already an observed/);
});
