import React, { useMemo, useRef, useState } from 'react';
import { BrainCircuit, ChevronDown, Download, RotateCcw, Upload } from 'lucide-react';
import modelGraph, { run } from './datasets/model-example.js';
import { matchesModelGraph, parsePredictions, predictionsCsv } from './datasets/model-example-import.js';
import { MAX_CSV_BYTES } from './data.js';
import './model-demo.css';

const fixed = value => Number(value).toFixed(4);
const compact = value => Number(value).toPrecision(4);

function Score({ value, layer, range }) {
  const [min, max] = range, zero = -min / (max - min) * 100, point = (value - min) / (max - min) * 100;
  return <span className="model-score"><span className="model-track" aria-hidden="true">
    <span className={`model-fill model-layer-${layer}`} style={{ left: `${Math.min(zero, point)}%`, width: `${Math.abs(point - zero)}%` }} />
    <span className="model-zero" style={{ left: `${zero}%` }} />
  </span><span>{compact(value)}</span></span>;
}

function Demo({ g, onSelect }) {
  const bundled = matchesModelGraph(g, modelGraph);
  const [imported, setImported] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(''), [label, setLabel] = useState('all'), [order, setOrder] = useState('score_2layer');
  const [limit, setLimit] = useState(40), file = useRef(null);
  const nodes = useMemo(() => new Map(g.nodes.map(node => [node.id, node])), [g]);
  const pairs = imported?.predictions ?? (bundled ? run.evaluation_pairs : []);
  const runId = imported?.runId ?? (bundled ? run.metadata.run_id : '');
  const ranked = useMemo(() => pairs.filter(pair => (!focus || [pair.source, pair.target].includes(focus)) &&
    (label === 'all' || pair.evaluation_label === Number(label))).sort((a, b) => {
    const score = pair => order === 'difference' ? Math.abs(pair.score_2layer - pair.score_1layer) : pair[order];
    return score(b) - score(a) || a.source.localeCompare(b.source) || a.target.localeCompare(b.target);
  }), [pairs, focus, label, order]);
  const range = useMemo(() => {
    const scores = pairs.flatMap(pair => [pair.score_1layer, pair.score_2layer]);
    return [Math.min(-0.001, ...scores), Math.max(0.001, ...scores)];
  }, [pairs]);
  async function importFile(event) {
    const selected = event.target.files?.[0];
    if (!selected) return;
    setBusy(true); setError('');
    try {
      if (selected.size > MAX_CSV_BYTES) throw new Error('Each CSV must be 5 MiB or smaller.');
      const result = parsePredictions(await selected.text(), g);
      setImported({ ...result, fileName: selected.name }); setFocus(''); setLabel('all'); setLimit(40);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); event.target.value = ''; }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([predictionsCsv(pairs, runId)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'predictions.csv'; link.click(); URL.revokeObjectURL(url);
  }
  return <section className="model-demo" aria-label="GCN research showcase">
    <div className="model-heading"><div><span className="model-kicker"><BrainCircuit size={15} /> OFFLINE MODEL EXAMPLE</span><h2>GCN link prediction</h2></div>
      <div className="model-actions">
        <input ref={file} type="file" accept=".csv,text/csv" aria-label="Predictions CSV" hidden onChange={importFile} />
        <button type="button" disabled={busy} onClick={() => file.current.click()}><Upload size={15} />Import CSV</button>
        <button type="button" className="model-icon" disabled={!pairs.length} title="Download predictions CSV" aria-label="Download predictions CSV" onClick={download}><Download size={16} /></button>
        {imported && <button type="button" className="model-icon" title="Restore bundled scores" aria-label="Restore bundled scores" onClick={() => { setImported(null); setError(''); setLimit(40); setFocus(''); setLabel('all'); }}><RotateCcw size={16} /></button>}
      </div>
    </div>
    <p className="model-disclosure">Synthetic graph · offline CPU training · held-out evaluation<br />Not a grant result, empirical finding or live inference. Raw scores are not probabilities.</p>
    {error && <p className="model-error" role="alert">{error}</p>}
    {!bundled && !imported && <p className="model-error" role="status">Bundled scores do not match this graph. No bundled predictions or metrics are shown.</p>}
    {imported ? <div className="model-imported"><b>Imported scores · training and architecture unverified</b><span>{imported.fileName} · run {runId}</span><span>Evaluation labels, if supplied, are unverified. Bundled metrics do not apply.</span></div> : bundled && <>
      <div className="model-observations"><span><b>{g.edges.length}</b> observed training edges</span><span><b>{run.evaluation_pairs.length}</b> held-out pairs · evaluation only</span></div>
      <div className="model-metric-wrap"><table className="model-metrics"><caption>Held-out ranking metrics · same split, seeds and fixed training budget</caption><thead><tr><th>Encoder</th><th>ROC AUC</th><th>Average precision</th><th>Parameters</th></tr></thead><tbody>{run.models.map(model => <tr key={model.id}>
        <th><span className={`model-swatch model-layer-${model.layers}`} />{model.layers} {model.layers === 1 ? 'layer' : 'layers'}</th><td>{fixed(model.evaluation.roc_auc)}</td><td>{fixed(model.evaluation.average_precision)}</td><td>{model.parameter_count}</td>
      </tr>)}</tbody></table></div>
    </>}
    <div className="model-controls">
      <label>Endpoint<select aria-label="Prediction endpoint" value={focus} onChange={event => { setFocus(event.target.value); setLimit(40); }}><option value="">All nodes</option>{g.nodes.map(node => <option key={node.id} value={node.id}>{node.label}</option>)}</select></label>
      <label>Evaluation label<select aria-label="Evaluation label filter" value={label} onChange={event => { setLabel(event.target.value); setLimit(40); }}><option value="all">All labels</option><option value="1">Positive</option><option value="0">Nonedge / negative</option></select></label>
      <label>Order<select aria-label="Score order" value={order} onChange={event => { setOrder(event.target.value); setLimit(40); }}><option value="score_2layer">2-layer score</option><option value="score_1layer">1-layer score</option><option value="difference">Absolute score difference</option></select></label>
    </div>
    <p className="model-status" role="status">{busy ? 'Reading local CSV…' : `${ranked.length} candidate pairs · ${Math.min(limit, ranked.length)} shown · ${imported ? 'imported' : 'bundled'} scores`}</p>
    <div className="model-predictions"><table><caption>Candidate scores only · no predicted links added to the observed graph</caption><thead><tr><th>Endpoint pair</th><th>1-layer score</th><th>2-layer score</th><th>Δ (2 − 1)</th><th>{imported ? 'Imported evaluation label (unverified)' : 'Held-out evaluation label'}</th></tr></thead><tbody>{ranked.slice(0, limit).map(pair => <tr key={JSON.stringify([pair.source, pair.target])}>
      <td className="model-pair"><button type="button" disabled={!onSelect} onClick={() => onSelect?.(pair.source)}>{nodes.get(pair.source).label}</button><span>↔</span><button type="button" disabled={!onSelect} onClick={() => onSelect?.(pair.target)}>{nodes.get(pair.target).label}</button></td>
      <td><Score value={pair.score_1layer} layer={1} range={range} /></td><td><Score value={pair.score_2layer} layer={2} range={range} /></td><td className="model-delta">{compact(pair.score_2layer - pair.score_1layer)}</td>
      <td className="model-eval">{pair.evaluation_label == null ? 'Not supplied' : imported ? (pair.evaluation_label ? 'Positive (unverified)' : 'Negative (unverified)') : pair.evaluation_label ? 'Synthetic positive' : 'Synthetic nonedge'}</td>
    </tr>)}</tbody></table>{!ranked.length && <p className="model-empty">No matching candidate pairs.</p>}</div>
    {ranked.length > limit && <button type="button" className="model-more" onClick={() => setLimit(value => value + 40)}><ChevronDown size={15} />Show 40 more</button>}
    <details className="model-provenance"><summary>Source and run metadata · {runId || 'no matching run'}</summary>
      {imported ? <dl><dt>Source</dt><dd>Local CSV: {imported.fileName}</dd><dt>Declared run</dt><dd>{runId}</dd><dt>Verification</dt><dd>Schema and graph-node checks only; no checkpoint loaded, training run or model provenance verified.</dd></dl> : bundled && <>
        <dl><dt>Run / source</dt><dd>{run.metadata.run_id} / {run.metadata.source}</dd><dt>Script</dt><dd>{run.metadata.script}</dd><dt>Script SHA-256</dt><dd>{run.metadata.script_sha256}</dd><dt>Runtime</dt><dd>CPU · Python {run.metadata.runtime.python} · NumPy {run.metadata.runtime.numpy} · scikit-learn {run.metadata.runtime.scikit_learn}</dd>
          <dt>Split</dt><dd>{run.metadata.split}. {run.training_pairs.length} training pairs, {run.evaluation_pairs.length} evaluation pairs. Evaluation labels never enter adjacency, features, loss or model selection.</dd>
          <dt>Features</dt><dd>{run.metadata.features}</dd><dt>Encoder</dt><dd>{run.metadata.encoder}</dd><dt>Decoder</dt><dd>{run.metadata.decoder}</dd><dt>Training</dt><dd>{run.metadata.optimizer}; {run.metadata.config.epochs} epochs, learning rate {run.metadata.config.learning_rate}, L2 {run.metadata.config.l2}, hidden width {run.metadata.config.hidden}.</dd>
          <dt>Seeds</dt><dd>Graph {run.metadata.config.graph_seed} · split {run.metadata.config.split_seed} · features {run.metadata.config.feature_seed} · weights {run.metadata.config.weight_seed}</dd>
          {run.models.map(model => <React.Fragment key={model.id}><dt>{model.layers}-layer training loss</dt><dd>{fixed(model.initial_loss)} → {fixed(model.final_loss)}</dd></React.Fragment>)}
          {Object.entries(run.metadata.input_sha256).map(([key, hash]) => <React.Fragment key={key}><dt>{key} SHA-256</dt><dd>{hash}</dd></React.Fragment>)}
        </dl><p>One small synthetic transductive split, not a benchmark of general superiority. No confidence intervals or calibration claims.</p>
      </>}
    </details>
  </section>;
}

export default function ModelDemo({ g, onSelect }) {
  const identity = JSON.stringify([g.directed, g.nodes.map(node => node.id), g.edges.map(edge => [edge.source, edge.target])]);
  return <Demo key={identity} g={g} onSelect={onSelect} />;
}
