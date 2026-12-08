import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import graph, { run } from '../src/datasets/model-example.js';
import { matchesModelGraph, parsePredictions, predictionsCsv } from '../src/datasets/model-example-import.js';
import { catalog } from '../src/datasets.js';

const key = (source, target) => JSON.stringify([source, target].sort());
const id = index => `n${String(index + 1).padStart(2, '0')}`;
const sha = text => createHash('sha256').update(text).digest('hex');
const header = 'source,target,score_1layer,score_2layer,run_id,evaluation_label\n';
const candidate = run.evaluation_pairs[0];
const row = (overrides = {}) => {
  const pair = { ...candidate, run_id: 'test-run', evaluation_label: 'positive', ...overrides };
  return [pair.source, pair.target, pair.score_1layer, pair.score_2layer, pair.run_id, pair.evaluation_label].join(',');
};

test('model graph publishes exactly training positives, never held-out or predicted edges', () => {
  assert.equal(catalog.find(entry => entry.key === 'model').graph, graph);
  assert.equal(graph.directed, false);
  assert.equal(graph.nodes.length, 36);
  assert.equal(graph.edges.length, 83);
  const published = new Set(graph.edges.map(edge => key(edge.source, edge.target)));
  const training = new Set(run.training_pairs.filter(([, , label]) => label === 1).map(([u, v]) => key(id(u), id(v))));
  assert.deepEqual(published, training);
  for (const pair of run.evaluation_pairs) assert.ok(!published.has(key(pair.source, pair.target)));
  for (const edge of graph.edges) {
    assert.equal(edge.attrs.split, 'train');
    assert.equal(edge.attrs.run_id, run.metadata.run_id);
    assert.equal(edge.attrs.synthetic, true);
    assert.equal(edge.relation, 'training observation');
    assert.ok(!('evaluation_label' in edge.attrs));
  }
  for (const node of graph.nodes) assert.deepEqual(Object.keys(node.attrs).sort(), ['source', 'synthetic']);
});

test('artifact covers each unordered pair exactly once with disjoint training/evaluation labels', () => {
  const training = new Set(run.training_pairs.map(([u, v]) => key(id(u), id(v))));
  const evaluation = new Set(run.evaluation_pairs.map(pair => key(pair.source, pair.target)));
  assert.equal(training.size, 472);
  assert.equal(evaluation.size, 158);
  assert.equal(training.size + evaluation.size, 36 * 35 / 2);
  for (const pair of evaluation) assert.ok(!training.has(pair));
  for (const [u, v, label] of run.training_pairs) {
    assert.ok(u >= 0 && u < v && v < 36);
    assert.ok([0, 1].includes(label));
  }
  // Sizes alone would pass with a self-pair or a duplicate standing in for a missing pair.
  const all = new Set();
  for (let u = 0; u < 36; u += 1) for (let v = u + 1; v < 36; v += 1) all.add(key(id(u), id(v)));
  assert.deepEqual(new Set([...training, ...evaluation]), all);
  assert.equal(run.training_pairs.length, training.size);
  assert.equal(run.evaluation_pairs.length, evaluation.size);
  for (const pair of run.evaluation_pairs) {
    assert.notEqual(pair.source, pair.target);
    assert.ok(graph.nodes.some(node => node.id === pair.source));
    assert.ok(graph.nodes.some(node => node.id === pair.target));
    assert.ok([0, 1].includes(pair.evaluation_label));
    assert.ok(Number.isFinite(pair.score_1layer) && Number.isFinite(pair.score_2layer));
  }
});

test('artifact binds its generator and training inputs, with genuine distinct model scores', () => {
  assert.equal(run.schema_version, 1);
  assert.equal(sha(readFileSync(new URL('../src/datasets/model-example-train.py', import.meta.url))), run.metadata.script_sha256);
  assert.equal(sha(JSON.stringify(run.training_pairs)), run.metadata.input_sha256.training_pairs);
  assert.equal(run.metadata.runtime.device, 'CPU');
  assert.deepEqual(run.models.map(model => model.layers), [1, 2]);
  assert.ok(run.evaluation_pairs.some(pair => Math.abs(pair.score_1layer - pair.score_2layer) > 0.1));
  assert.match(run.metadata.decoder, /not probability/);
  assert.match(run.metadata.scope, /not a grant result/);
  for (const model of run.models) {
    assert.ok(model.final_loss < model.initial_loss);
    // Independent pairwise AUC check, including the correct half-credit for ties.
    const field = model.layers === 1 ? 'score_1layer' : 'score_2layer';
    const positives = run.evaluation_pairs.filter(pair => pair.evaluation_label === 1);
    const negatives = run.evaluation_pairs.filter(pair => pair.evaluation_label === 0);
    let wins = 0;
    for (const a of positives) for (const b of negatives) wins += a[field] > b[field] ? 1 : a[field] === b[field] ? 0.5 : 0;
    assert.ok(Math.abs(wins / (positives.length * negatives.length) - model.evaluation.roc_auc) < 1e-12);
  }
});

test('CSV roundtrip preserves scores and marks labels as separate evaluation values', () => {
  const csv = predictionsCsv(run.evaluation_pairs, run.metadata.run_id);
  const parsed = parsePredictions(csv, graph);
  assert.equal(parsed.runId, run.metadata.run_id);
  assert.deepEqual(parsed.predictions, run.evaluation_pairs);
  const unlabeled = parsePredictions(header + row({ evaluation_label: '' }), graph);
  assert.equal(unlabeled.predictions[0].evaluation_label, null);
  const withoutOptionalColumn = header.replace(',evaluation_label', '') + row().split(',').slice(0, 5).join(',');
  assert.equal(parsePredictions(withoutOptionalColumn, graph).predictions[0].evaluation_label, null);
});

test('CSV import rejects bad IDs, observed/self/duplicate pairs and malformed scores or provenance', () => {
  const before = structuredClone(graph);
  for (const overrides of [
    { source: 'missing' }, { target: candidate.source }, { score_1layer: '' },
    { score_1layer: 'NaN' }, { score_2layer: 'Infinity' }, { score_1layer: '0x12' },
    { score_1layer: '1e7' }, { run_id: '' }, { evaluation_label: 'training' },
    { source: graph.edges[0].source, target: graph.edges[0].target },
  ]) assert.throws(() => parsePredictions(header + row(overrides), graph));
  assert.throws(() => parsePredictions(header + row() + '\n' + row(), graph), /Duplicate/);
  assert.throws(() => parsePredictions(header + row() + '\n' + row({ source: candidate.target, target: candidate.source }), graph), /Duplicate/);
  assert.throws(() => parsePredictions(header + row() + '\n' + row({ ...run.evaluation_pairs[1], run_id: 'other', evaluation_label: 'positive' }), graph), /same run_id/);
  assert.throws(() => parsePredictions('source,target\na,b', graph), /Missing column/);
  assert.throws(() => parsePredictions(header.trim() + ',checkpoint\n' + row() + ',payload', graph), /Unknown columns/);
  assert.throws(() => parsePredictions(header, graph), /empty/);
  assert.deepEqual(graph, before);
});

test('graph binding checks topology, not just names; CSV export escapes spreadsheet formulas', () => {
  assert.ok(matchesModelGraph(structuredClone(graph), graph));
  assert.ok(matchesModelGraph({ ...graph, nodes: [...graph.nodes].reverse(), edges: [...graph.edges].reverse() }, graph));
  assert.ok(!matchesModelGraph({ ...graph, edges: graph.edges.slice(1) }, graph));
  assert.ok(!matchesModelGraph({ ...graph, directed: true }, graph));
  assert.ok(!matchesModelGraph({ ...graph, nodes: graph.nodes.map((node, index) => index ? node : { ...node, id: 'changed' }) }, graph));
  assert.match(predictionsCsv([candidate], '=HYPERLINK("example.invalid")'), /'=HYPERLINK/);
});
