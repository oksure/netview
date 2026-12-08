import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, RotateCcw, Upload } from 'lucide-react';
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
      if (selected.size > MAX_CSV_BYTES) throw new Error('CSV 파일은 각각 5 MiB 이하여야 합니다.');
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
  return <section className="model-demo" aria-label="GCN 연구 예시">
    <div className="model-heading"><h2>GCN 링크 예측</h2>
      <div className="model-actions">
        <input ref={file} type="file" accept=".csv,text/csv" aria-label="예측 CSV" hidden onChange={importFile} />
        <button type="button" disabled={busy} onClick={() => file.current.click()}><Upload size={15} />CSV 가져오기</button>
        <button type="button" className="model-icon" disabled={!pairs.length} title="예측 CSV 내려받기" aria-label="예측 CSV 내려받기" onClick={download}><Download size={16} /></button>
        {imported && <button type="button" className="model-icon" title="내장 점수 복원" aria-label="내장 점수 복원" onClick={() => { setImported(null); setError(''); setLimit(40); setFocus(''); setLabel('all'); }}><RotateCcw size={16} /></button>}
      </div>
    </div>
    {!imported && <p className="model-disclosure">합성 그래프, 오프라인 CPU 학습, 보류 평가(held-out)<br />연구비 사업의 결과도, 실증적 발견도, 실시간 추론도 아닙니다. 원점수는 확률이 아닙니다.</p>}
    {error && <p className="model-error" role="alert">{error}</p>}
    {!bundled && !imported && <p className="model-error" role="status">내장 점수가 이 그래프와 맞지 않습니다. 내장 예측과 지표를 표시하지 않습니다.</p>}
    {imported ? <div className="model-imported"><b>가져온 점수: 학습과 구조 미검증</b><span>{imported.fileName}, 실행 {runId}</span><span>평가 레이블이 있어도 검증되지 않았습니다. 내장 지표는 적용되지 않습니다.</span></div> : bundled && <>
      <div className="model-observations"><span>관측된 학습 엣지 <b>{g.edges.length}</b>개</span><span>보류 쌍 <b>{run.evaluation_pairs.length}</b>개 (평가 전용)</span></div>
      <div className="model-metric-wrap"><table className="model-metrics"><caption>보류 평가 순위 지표: 같은 분할, 같은 시드, 고정 학습 예산</caption><thead><tr><th>인코더</th><th>ROC AUC</th><th>평균 정밀도</th><th>매개변수</th></tr></thead><tbody>{run.models.map(model => <tr key={model.id}>
        <th><span className={`model-swatch model-layer-${model.layers}`} />{model.layers}계층</th><td>{fixed(model.evaluation.roc_auc)}</td><td>{fixed(model.evaluation.average_precision)}</td><td>{model.parameter_count}</td>
      </tr>)}</tbody></table></div>
    </>}
    <div className="model-controls">
      <label>끝점<select aria-label="예측 끝점" value={focus} onChange={event => { setFocus(event.target.value); setLimit(40); }}><option value="">전체 노드</option>{g.nodes.map(node => <option key={node.id} value={node.id}>{node.label}</option>)}</select></label>
      <label>평가 레이블<select aria-label="평가 레이블 필터" value={label} onChange={event => { setLabel(event.target.value); setLimit(40); }}><option value="all">전체 레이블</option><option value="1">양성</option><option value="0">비연결, 음성</option></select></label>
      <label>정렬<select aria-label="점수 정렬" value={order} onChange={event => { setOrder(event.target.value); setLimit(40); }}><option value="score_2layer">2계층 점수</option><option value="score_1layer">1계층 점수</option><option value="difference">점수 차이 절댓값</option></select></label>
    </div>
    <p className="model-status" role="status">{busy ? '로컬 CSV를 읽는 중…' : `후보 쌍 ${ranked.length}개, ${Math.min(limit, ranked.length)}개 표시, ${imported ? '가져온' : '내장'} 점수`}</p>
    <div className="model-predictions"><table><caption>후보 점수만 표시합니다. 예측 링크는 관측 그래프에 추가되지 않습니다.</caption><thead><tr><th>끝점 쌍</th><th>1계층 점수</th><th>2계층 점수</th><th>Δ (2계층 − 1계층)</th><th>{imported ? '가져온 평가 레이블 (미검증)' : '보류 평가 레이블'}</th></tr></thead><tbody>{ranked.slice(0, limit).map(pair => <tr key={JSON.stringify([pair.source, pair.target])}>
      <td className="model-pair"><button type="button" disabled={!onSelect} onClick={() => onSelect?.(pair.source)}>{nodes.get(pair.source).label}</button><span>↔</span><button type="button" disabled={!onSelect} onClick={() => onSelect?.(pair.target)}>{nodes.get(pair.target).label}</button></td>
      <td><Score value={pair.score_1layer} layer={1} range={range} /></td><td><Score value={pair.score_2layer} layer={2} range={range} /></td><td className="model-delta">{compact(pair.score_2layer - pair.score_1layer)}</td>
      <td className="model-eval">{pair.evaluation_label == null ? '미제공' : imported ? (pair.evaluation_label ? '양성 (미검증)' : '음성 (미검증)') : pair.evaluation_label ? '합성 양성' : '합성 비연결'}</td>
    </tr>)}</tbody></table>{!ranked.length && <p className="model-empty">조건에 맞는 후보 쌍이 없습니다.</p>}</div>
    {ranked.length > limit && <button type="button" className="model-more" onClick={() => setLimit(value => value + 40)}><ChevronDown size={15} />40개 더 보기</button>}
    <details className="model-provenance"><summary>출처와 실행 메타데이터: {runId || '일치하는 실행 없음'}</summary>
      {imported ? <dl><dt>출처</dt><dd>로컬 CSV: {imported.fileName}</dd><dt>선언된 실행</dt><dd>{runId}</dd><dt>검증 범위</dt><dd>스키마와 그래프 노드만 확인했습니다. 체크포인트 로드, 학습 실행, 모델 출처는 검증하지 않았습니다.</dd></dl> : bundled && <>
        <dl><dt>실행 / 출처</dt><dd>{run.metadata.run_id} / {run.metadata.source}</dd><dt>스크립트</dt><dd>{run.metadata.script}</dd><dt>Script SHA-256</dt><dd>{run.metadata.script_sha256}</dd><dt>런타임</dt><dd>CPU, Python {run.metadata.runtime.python}, NumPy {run.metadata.runtime.numpy}, scikit-learn {run.metadata.runtime.scikit_learn}</dd>
          <dt>분할</dt><dd>{run.metadata.split}. 학습 쌍 {run.training_pairs.length}개, 평가 쌍 {run.evaluation_pairs.length}개. 평가 레이블은 인접 행렬, 특징, 손실, 모델 선택에 쓰이지 않습니다.</dd>
          <dt>특징</dt><dd>{run.metadata.features}</dd><dt>인코더</dt><dd>{run.metadata.encoder}</dd><dt>디코더</dt><dd>{run.metadata.decoder}</dd><dt>학습</dt><dd>{run.metadata.optimizer}; 에폭 {run.metadata.config.epochs}, 학습률 {run.metadata.config.learning_rate}, L2 {run.metadata.config.l2}, 은닉 폭 {run.metadata.config.hidden}.</dd>
          <dt>시드</dt><dd>그래프 {run.metadata.config.graph_seed}, 분할 {run.metadata.config.split_seed}, 특징 {run.metadata.config.feature_seed}, 가중치 {run.metadata.config.weight_seed}</dd>
          {run.models.map(model => <React.Fragment key={model.id}><dt>{model.layers}계층 학습 손실</dt><dd>{fixed(model.initial_loss)} → {fixed(model.final_loss)}</dd></React.Fragment>)}
          {Object.entries(run.metadata.input_sha256).map(([key, hash]) => <React.Fragment key={key}><dt>{key} SHA-256</dt><dd>{hash}</dd></React.Fragment>)}
        </dl><p>작은 합성 트랜스덕티브 분할 하나의 결과이며, 일반적 우월성을 보이는 벤치마크가 아닙니다. 신뢰구간이나 보정(calibration)에 관한 주장은 없습니다.</p>
      </>}
    </details>
  </section>;
}

export default function ModelDemo({ g, onSelect }) {
  const identity = JSON.stringify([g.directed, g.nodes.map(node => node.id), g.edges.map(edge => [edge.source, edge.target, edge.directed ?? g.directed])]);
  return <Demo key={identity} g={g} onSelect={onSelect} />;
}
