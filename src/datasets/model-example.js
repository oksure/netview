import run from './model-example-run.json' with { type: 'json' };

export { run };

// Only training positives become explorer edges. Scores and evaluation labels
// deliberately live outside this graph, never in node attributes or adjacency.
const modelGraph = {
  name: 'Synthetic GCN link prediction', directed: false,
  nodes: Array.from({ length: run.metadata.config.nodes }, (_, index) => ({
    id: `n${String(index + 1).padStart(2, '0')}`,
    label: `Node ${String(index + 1).padStart(2, '0')}`, type: 'Synthetic entity',
    attrs: { synthetic: true, source: run.metadata.source }, row: index + 2,
  })),
  edges: run.training_pairs.filter(([, , label]) => label === 1).map(([source, target], index) => ({
    source: `n${String(source + 1).padStart(2, '0')}`,
    target: `n${String(target + 1).padStart(2, '0')}`,
    relation: 'training observation', row: index + 2,
    attrs: {
      synthetic: true, split: 'train', source: run.metadata.source,
      run_id: run.metadata.run_id, source_record: `T${index + 1}`,
    },
  })),
};

export default modelGraph;
