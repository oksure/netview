import React, { useEffect, useId, useRef, useState } from 'react';
import { FileSpreadsheet, FileUp, Upload, X } from 'lucide-react';
import { buildGraph, inferMapping, MAX_CSV_BYTES, parseCsv, parseEdgeDirection } from './data.js';
import './import.css';

const fields = { nodes: ['id', 'label', 'type'], edges: ['source', 'target', 'relation', 'weight', 'year', 'time', 'directed'] };
const labels = { id: '노드 ID', label: '이름', type: '유형', source: '출발 ID', target: '도착 ID',
  relation: '관계', weight: '가중치', year: '연도', time: '시각', directed: '엣지 방향' };
const required = new Set(['id', 'source', 'target']);

function MappedPreview({ table, mapping, kind, directed }) {
  const selected = fields[kind].filter((field) => mapping[field]);
  if (!selected.length || !table.rows.length) return null;
  function previewValue(record, field) {
    const raw = record.values[mapping[field]];
    if (field !== 'directed') return raw || '—';
    const direction = parseEdgeDirection(raw);
    if (direction === null) return `잘못된 값: ${raw}`;
    if (direction === undefined) return `기본값(${directed ? '유향' : '무방향'})`;
    return `${direction ? '유향' : '무방향'} (${raw.trim()})`;
  }
  return <div className="importPreview" role="region" aria-label={`${kind === 'nodes' ? '노드' : '엣지'} 미리보기`}
    tabIndex={0}>
    <table>
      <caption>미리보기: 첫 {Math.min(5, table.rows.length)}행</caption>
      <thead><tr><th scope="col">CSV 행</th>{selected.map((field) => <th key={field} scope="col">
        {labels[field]}<small>{mapping[field]}</small>
      </th>)}</tr></thead>
      <tbody>{table.rows.slice(0, 5).map((record) => <tr key={record.row}>
        <th scope="row">#{record.row}</th>
        {selected.map((field) => <td key={field}>{previewValue(record, field)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

export default function Import({ onClose, onLoad }) {
  const prefix = useId();
  const dialog = useRef(null);
  const versions = useRef({ nodes: 0, edges: 0 });
  const [tables, setTables] = useState({ nodes: null, edges: null });
  const [mappings, setMappings] = useState({ nodes: {}, edges: {} });
  const [filenames, setFilenames] = useState({ nodes: '', edges: '' });
  const [reading, setReading] = useState({ nodes: false, edges: false });
  const [errors, setErrors] = useState({ nodes: [], edges: [], graph: [] });
  const [name, setName] = useState('가져온 네트워크');
  const [directed, setDirected] = useState(false);
  const [dragging, setDragging] = useState('');

  useEffect(() => {
    const previous = document.activeElement;
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    modal?.querySelector('input')?.focus();
    return () => {
      versions.current.nodes += 1;
      versions.current.edges += 1;
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Tab') {
      const controls = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]')];
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  }

  async function readFile(kind, file) {
    const version = ++versions.current[kind];
    setTables((current) => ({ ...current, [kind]: null }));
    setMappings((current) => ({ ...current, [kind]: {} }));
    setFilenames((current) => ({ ...current, [kind]: file?.name || '' }));
    setErrors((current) => ({ ...current, [kind]: [], graph: [] }));
    setReading((current) => ({ ...current, [kind]: Boolean(file) }));
    if (!file) return;
    try {
      if (file.size > MAX_CSV_BYTES) throw new Error('CSV 파일은 각각 5 MiB 이하여야 합니다.');
      const table = parseCsv(await file.text());
      if (versions.current[kind] !== version) return;
      setTables((current) => ({ ...current, [kind]: table }));
      setMappings((current) => ({ ...current, [kind]: inferMapping(table.columns, kind) }));
    } catch (error) {
      if (versions.current[kind] !== version) return;
      setErrors((current) => ({ ...current, [kind]: error.issues || [error.message || '파일을 읽을 수 없습니다.'] }));
    } finally {
      if (versions.current[kind] === version) {
        setReading((current) => ({ ...current, [kind]: false }));
      }
    }
  }

  function submit(event) {
    event.preventDefault();
    if (blocked) return;
    let graph;
    try {
      graph = buildGraph({ name, directed, nodeTable: tables.nodes, edgeTable: tables.edges,
        nodeMapping: mappings.nodes, edgeMapping: mappings.edges });
    } catch (error) {
      setErrors((current) => ({ ...current, graph: error.issues || [error.message] }));
      return;
    }
    onLoad(graph);
  }

  const blocked = reading.nodes || reading.edges || (!tables.nodes && !tables.edges)
    || errors.nodes.length > 0 || errors.edges.length > 0;

  return (
    <dialog ref={dialog} className="importDialog" aria-modal="true" aria-labelledby={`${prefix}-title`}
      onKeyDown={handleKeyDown}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); setDragging(''); }}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={submit}>
        <header className="importHeader">
          <h2 id={`${prefix}-title`}><FileUp size={20} aria-hidden="true" /> CSV 가져오기</h2>
          <p className="importLead">노드 파일, 엣지 파일 가운데 하나만 있어도 열 수 있습니다.</p>
          <button type="button" onClick={onClose} aria-label="가져오기 닫기" title="가져오기 닫기"><X size={18} /></button>
        </header>

        <label htmlFor={`${prefix}-name`}>네트워크 이름</label>
        <input id={`${prefix}-name`} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />

        {['nodes', 'edges'].map((kind) => (
          <fieldset key={kind} className="importFile">
            <legend>{kind === 'nodes' ? '노드' : '엣지'}</legend>
            <div className={`dropZone${dragging === kind ? ' dragging' : ''}${filenames[kind] ? ' filled' : ''}`}
              onDragOver={(event) => { event.preventDefault(); setDragging(kind); }}
              onDragLeave={() => setDragging('')}
              onDrop={(event) => { event.preventDefault(); setDragging(''); const file = event.dataTransfer.files?.[0]; if (file) readFile(kind, file); }}>
              <input id={`${prefix}-${kind}-file`} className="sr-only" type="file" accept=".csv,text/csv,text/plain"
                aria-describedby={`${prefix}-limits`} aria-invalid={errors[kind].length > 0}
                onChange={(event) => readFile(kind, event.target.files?.[0])} />
              <label htmlFor={`${prefix}-${kind}-file`} className="dropLabel">
                <FileSpreadsheet size={20} aria-hidden="true" />
                <span><strong>{filenames[kind] || (kind === 'nodes' ? '노드 CSV 선택 (선택 사항)' : '엣지 CSV 선택 (선택 사항)')}</strong>
                  <small>{filenames[kind] ? '다른 파일을 고르려면 누르세요' : '파일을 끌어다 놓거나 눌러서 고르세요'}</small></span>
              </label>
              {filenames[kind] && <button type="button" className="dropClear" aria-label={`${kind === 'nodes' ? '노드' : '엣지'} 파일 제거`}
                title={`${kind === 'nodes' ? '노드' : '엣지'} 파일 제거`}
                onClick={() => {
                  const input = document.getElementById(`${prefix}-${kind}-file`);
                  if (input) input.value = '';
                  readFile(kind, null);
                }}><X size={16} aria-hidden="true" /></button>}
            </div>
            {reading[kind] && <p role="status" className="importCount">파일 읽는 중…</p>}
            {tables[kind] && <>
              <p className="importCount">{tables[kind].rows.length.toLocaleString('ko-KR')}행, {tables[kind].columns.length}열을 읽었습니다. 열을 확인해 주세요.</p>
              <div className="importMappings">
                {fields[kind].map((field) => (
                  <label key={field} htmlFor={`${prefix}-${kind}-${field}`}>
                    {labels[field]}{required.has(field) ? ' *' : ''}
                    <select id={`${prefix}-${kind}-${field}`} aria-label={labels[field]} value={mappings[kind][field] || ''}
                      required={required.has(field)} onChange={(event) => {
                        setMappings((current) => ({ ...current, [kind]: { ...current[kind], [field]: event.target.value } }));
                        setErrors((current) => ({ ...current, graph: [] }));
                      }}>
                      <option value="">{required.has(field) ? '열 선택' : field === 'directed' ? '전체 기본값' : '지정 안 함'}</option>
                      {tables[kind].columns.map((column) => <option key={column} value={column}>{column}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <MappedPreview table={tables[kind]} mapping={mappings[kind]} kind={kind} directed={directed} />
            </>}
            {errors[kind].length > 0 && <ul role="alert" className="importErrors">
              {errors[kind].map((message, index) => <li key={index}>{message}</li>)}
            </ul>}
          </fieldset>
        ))}

        {tables.edges && !tables.nodes && !reading.nodes && !errors.nodes.length && <p className="importCount" role="status">
          출발 ID와 도착 ID에서 노드 {new Set(tables.edges.rows.flatMap((record) =>
            ['source', 'target'].map((field) => String(record.values[mappings.edges[field]] ?? '').trim()).filter(Boolean))).size.toLocaleString('ko-KR')}개
        </p>}
        <p id={`${prefix}-limits`} className="importLimits">파일당 최대 5 MiB, 10,000행, 100열. 파일은 이 브라우저에서만 읽습니다.</p>
        <label className="importDirected" htmlFor={`${prefix}-directed`}>
          <input id={`${prefix}-directed`} type="checkbox" role="switch" checked={directed}
            onChange={(event) => setDirected(event.target.checked)} /> 기본 엣지 방향 있음
        </label>
        {errors.graph.length > 0 && <ul role="alert" className="importErrors">
          {errors.graph.map((message, index) => <li key={index}>{message}</li>)}
        </ul>}
        <footer className="importActions">
          <button type="button" onClick={onClose}>취소</button>
          <button type="submit" disabled={blocked}><Upload size={16} aria-hidden="true" /> 네트워크 열기</button>
        </footer>
      </form>
    </dialog>
  );
}
