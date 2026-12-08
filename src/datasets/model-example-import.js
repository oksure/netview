import Papa from 'papaparse';
import { parseCsv } from '../data.js';

const required = ['source', 'target', 'score_1layer', 'score_2layer', 'run_id'];
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
// The key carries the direction, so an edge whose own direction changed is a different edge.
const pairKey = (source, target, directed) => JSON.stringify([directed, ...(directed ? [source, target] : [source, target].sort())]);
// An edge's own direction wins over the graph default (CSV imports may mix both).
const edgeKey = (graph, edge) => pairKey(edge.source, edge.target, edge.directed ?? graph.directed);
// Export prefixes a quote to cells that a spreadsheet would run as a formula, and to cells that
// already start with a quote, so import can drop exactly one leading quote and get the value back.
const formula = /^[=+\-@\t\r']/;
const unescapeCell = value => value.startsWith("'") && formula.test(value.slice(1)) ? value.slice(1) : value;

export function matchesModelGraph(graph, expected) {
  if (graph.directed !== expected.directed || graph.nodes.length !== expected.nodes.length || graph.edges.length !== expected.edges.length) return false;
  const nodes = new Set(graph.nodes.map(node => node.id));
  const edges = new Set(graph.edges.map(edge => edgeKey(graph, edge)));
  return expected.nodes.every(node => nodes.has(node.id)) && expected.edges.every(edge => edges.has(edgeKey(expected, edge)));
}

export function parsePredictions(text, graph) {
  const table = parseCsv(text);
  for (const field of required) if (!table.columns.includes(field)) throw new Error(`Missing column: ${field}.`);
  const unknown = table.columns.filter(column => ![...required, 'evaluation_label'].includes(column));
  if (unknown.length) throw new Error(`Unknown columns: ${unknown.join(', ')}.`);
  if (!table.rows.length) throw new Error('The predictions CSV is empty.');
  const nodes = new Set(graph.nodes.map(node => node.id));
  const observed = new Set(graph.edges.map(edge => edgeKey(graph, edge)));
  const pairs = new Set(), runs = new Set();
  const predictions = table.rows.map(({ row, values }) => {
    const [source, target, runId] = ['source', 'target', 'run_id'].map(field => unescapeCell(values[field]).trim());
    const fail = message => { throw new Error(`CSV record ${row}: ${message}`); };
    if (!nodes.has(source) || !nodes.has(target)) fail('source and target must match graph node IDs.');
    if (source === target) fail('Self-pairs are not candidates.');
    const key = pairKey(source, target, graph.directed);
    // Either an undirected edge or one pointing this way already observes the pair.
    if (observed.has(pairKey(source, target, true)) || observed.has(pairKey(source, target, false)) ||
        (!graph.directed && observed.has(pairKey(target, source, true)))) fail('Candidate is already an observed graph edge.');
    if (pairs.has(key)) fail('Duplicate candidate pair.');
    pairs.add(key);
    if (!runId || runId.length > 160 || /[\r\n\t]/.test(runId)) fail('run_id must be a nonempty single-line value, at most 160 characters.');
    runs.add(runId);
    const scores = Object.fromEntries(['score_1layer', 'score_2layer'].map(field => {
      const value = values[field].trim(), score = Number(value);
      if (!numeric.test(value) || !Number.isFinite(score) || Math.abs(score) > 1e6) fail(`${field} must be a finite raw score between -1000000 and 1000000.`);
      return [field, score];
    }));
    const label = values.evaluation_label?.trim() ?? '';
    if (!['', 'positive', 'negative'].includes(label)) fail('evaluation_label must be empty, positive or negative.');
    return { source, target, ...scores, evaluation_label: label === '' ? null : label === 'positive' ? 1 : 0 };
  });
  if (runs.size !== 1) throw new Error('All rows must have the same run_id.');
  return { runId: [...runs][0], predictions };
}

export function predictionsCsv(predictions, runId) {
  return Papa.unparse(predictions.map(pair => ({
    source: pair.source, target: pair.target,
    score_1layer: pair.score_1layer, score_2layer: pair.score_2layer, run_id: runId,
    evaluation_label: pair.evaluation_label === 1 ? 'positive' : pair.evaluation_label === 0 ? 'negative' : '',
  })), { escapeFormulae: formula });
}
