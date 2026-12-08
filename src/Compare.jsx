import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, ArrowRight, MoveHorizontal } from 'lucide-react';
import { compareNeighborhoods, comparisonState, edgeDirected, hasDirectedEdge } from './compare.js';
import { BLANK_RELATION } from './inquiry.js';
import './compare.css';

function Evidence({ paths, side, center, nodes, isDirected, onSelect }) {
  return <div className="compare-evidence">
    <h4>{side}: {nodes.get(center).label}</h4>
    <ol>{paths.map((path, index) => <li key={index}>
      <div className="compare-route">{path.nodes.map((id, step) => <React.Fragment key={id}>
        {step > 0 && (isDirected(path.edges[step - 1])
          ? <ArrowRight size={13} aria-label="방향" /> : <MoveHorizontal size={13} aria-label="연결" />)}
        <button type="button" disabled={!onSelect} onClick={() => onSelect?.(id)}>{nodes.get(id).label}</button>
      </React.Fragment>)}</div>
      <ul className="compare-records">{path.edges.map((edge, step) => <li key={step}>
        <span className="compare-row">엣지 #{edge.row ?? '?'}</span>{' '}
        <span>{nodes.get(edge.source).label} {isDirected(edge) ? '→' : '↔'} {nodes.get(edge.target).label} ({edge.relation || BLANK_RELATION})</span>
        {edge.attrs?.source && <small>{edge.attrs.source}{edge.attrs.source_record ? ` / ${edge.attrs.source_record}` : ''}</small>}
      </li>)}</ul>
    </li>)}</ol>
  </div>;
}

function Comparison({ g, onSelect, state, onChange, converted }) {
  const current = comparisonState(g, state), { a, b, direction, hops } = current;
  const update = change => onChange({ ...current, ...change });
  const setA = value => update({ a: value }), setB = value => update({ b: value });
  const setDirection = value => update({ direction: value }), setHops = value => update({ hops: value });
  const nodes = useMemo(() => new Map(g.nodes.map(node => [node.id, node])), [g]);
  const directed = useMemo(() => hasDirectedEdge(g), [g]);
  const isDirected = edge => edgeDirected(g, edge);
  const result = useMemo(() => compareNeighborhoods(g, a, b, { direction, hops }), [g, a, b, direction, hops]);
  const groups = [
    ['aOnly', 'A만', 'A'], ['common', '공통', 'A ∩ B'], ['bOnly', 'B만', 'B'],
  ];
  const total = Object.values(result.groups).reduce((sum, group) => sum + group.length, 0);
  const synthetic = g.nodes.every(node => node.attrs?.synthetic === true);
  return <section className="compare-view" aria-label="두 노드 비교">
    <div className="compare-heading"><h2>두 노드 비교</h2>
      {synthetic && <span className="compare-synthetic">합성 데이터, 실제 관측 자료 아님</span>}
    </div>
    <div className="compare-controls">
      <label><span>A</span><select aria-label="노드 A" value={a} onChange={event => setA(event.target.value)}>
        {g.nodes.map(node => <option key={node.id} value={node.id} disabled={node.id === b}>{node.label}</option>)}
      </select></label>
      <button type="button" className="compare-swap" title="A와 B 바꾸기" aria-label="A와 B 바꾸기" onClick={() => update({ a: b, b: a })}><ArrowLeftRight size={17} /></button>
      <label><span>B</span><select aria-label="노드 B" value={b} onChange={event => setB(event.target.value)}>
        {g.nodes.map(node => <option key={node.id} value={node.id} disabled={node.id === a}>{node.label}</option>)}
      </select></label>
      <label className="compare-direction"><span>방향</span><select aria-label="비교 방향" value={directed ? direction : 'undirected'} disabled={!directed} onChange={event => setDirection(event.target.value)}>
        {directed ? <><option value="upstream">상류: 들어오는 연결</option><option value="downstream">하류: 나가는 연결</option></> : <option value="undirected">무방향 연결</option>}
      </select></label>
      <div className="compare-depth" role="group" aria-label="경로 범위">
        <button type="button" aria-pressed={hops === 1} onClick={() => setHops(1)}>1단계</button>
        <button type="button" aria-pressed={hops === 2} onClick={() => setHops(2)}>2단계 이내</button>
      </div>
    </div>
    <div className="compare-scope"><span>{directed ? (direction === 'upstream' ? '연결 방향: 이웃 → A/B' : '연결 방향: A/B → 이웃') : '방향 없는 연결'}</span><span>시작 노드 A/B 제외, {hops === 1 ? '직접 연결' : '1단계와 2단계 경로'}</span></div>
    <p className="compare-status" role="status">A만 {result.groups.aOnly.length}, 공통 {result.groups.common.length}, B만 {result.groups.bOnly.length}, {total}개 노드</p>
    <div className="compare-lanes">{groups.map(([key, title, badge]) => <section key={key} className={`compare-lane compare-${key}`} aria-label={title}>
      <div className="compare-lane-heading"><span className="compare-membership">{badge}</span><h3>{title}</h3><b>{result.groups[key].length}</b></div>
      <ul className="compare-node-list">{result.groups[key].map(({ node, aPaths, bPaths, aTotal, bTotal }) => <li className="compare-node" key={node.id}>
        <div className="compare-node-heading"><button type="button" disabled={!onSelect} onClick={() => onSelect?.(node.id)}>{node.label}</button><span>{node.type}</span></div>
        <div className="compare-distances">{[['A', aPaths], ['B', bPaths]].filter(([, paths]) => paths.length).map(([side, paths]) => <span key={side}>{side}: {Math.min(...paths.map(path => path.edges.length))}단계</span>)}</div>
        <details><summary>관측 경로 {aTotal + bTotal}개{aPaths.length + bPaths.length < aTotal + bTotal ? ` (짧은 경로부터 ${aPaths.length + bPaths.length}개 표시)` : ''}</summary>
          {aPaths.length > 0 && <Evidence paths={aPaths} side="A" center={a} nodes={nodes} isDirected={isDirected} onSelect={onSelect} />}
          {bPaths.length > 0 && <Evidence paths={bPaths} side="B" center={b} nodes={nodes} isDirected={isDirected} onSelect={onSelect} />}
        </details>
      </li>)}</ul>
      {!result.groups[key].length && <p className="compare-empty">해당 노드 없음</p>}
    </section>)}</div>
    <p className="compare-footnote">분류는 현재 데이터와 선택한 경로 범위에 한정됩니다. ‘A만’, ‘B만’은 실제 공급망의 독점 관계나 위험도를 뜻하지 않습니다. {converted ? '엣지 번호는 예제를 CSV로 바꿨다고 가정한 변환 레코드 번호입니다.' : '엣지 번호는 헤더를 포함한 레코드 번호입니다.'}</p>
  </section>;
}

// The parent may own the choices (state/onChange) so they survive leaving the tab; otherwise
// they live here. Choices that no longer fit the graph fall back to the defaults.
export default function Compare({ g, onSelect, state, onChange, converted = false }) {
  const [local, setLocal] = useState(null);
  if (g.nodes.length < 2) return <section className="compare-view"><p role="status">비교할 노드가 두 개 이상 필요합니다.</p></section>;
  return <Comparison converted={converted} g={g} onSelect={onSelect} state={onChange ? state : local} onChange={onChange ?? setLocal} />;
}
