import React, { useEffect, useId, useRef, useState } from 'react';
import { FileUp, Upload, X } from 'lucide-react';
import { buildGraph, inferMapping, MAX_CSV_BYTES, parseCsv } from './data.js';

const fields = { nodes: ['id', 'label', 'type'], edges: ['source', 'target', 'relation'] };
const required = new Set(['id', 'source', 'target']);

export default function Import({ onClose, onLoad }) {
  const prefix = useId();
  const dialog = useRef(null);
  const versions = useRef({ nodes: 0, edges: 0 });
  const [tables, setTables] = useState({ nodes: null, edges: null });
  const [mappings, setMappings] = useState({ nodes: {}, edges: {} });
  const [filenames, setFilenames] = useState({ nodes: '', edges: '' });
  const [reading, setReading] = useState({ nodes: false, edges: false });
  const [errors, setErrors] = useState({ nodes: [], edges: [], graph: [] });
  const [name, setName] = useState('Imported network');
  const [directed, setDirected] = useState(false);

  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.querySelector('input')?.focus();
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
      const controls = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)')];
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
      if (file.size > MAX_CSV_BYTES) throw new Error('Each CSV file must be 5 MiB or smaller.');
      const table = parseCsv(await file.text());
      if (versions.current[kind] !== version) return;
      setTables((current) => ({ ...current, [kind]: table }));
      setMappings((current) => ({ ...current, [kind]: inferMapping(table.columns, kind) }));
    } catch (error) {
      if (versions.current[kind] !== version) return;
      setErrors((current) => ({ ...current, [kind]: error.issues || [error.message || 'Unable to read this file.'] }));
    } finally {
      if (versions.current[kind] === version) {
        setReading((current) => ({ ...current, [kind]: false }));
      }
    }
  }

  function submit(event) {
    event.preventDefault();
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

  const blocked = reading.nodes || reading.edges || !tables.nodes || errors.nodes.length > 0 || errors.edges.length > 0;

  return (
    <dialog ref={dialog} open className="importDialog" aria-modal="true" aria-labelledby={`${prefix}-title`}
      onKeyDown={handleKeyDown}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <form onSubmit={submit}>
        <header className="importHeader">
          <h2 id={`${prefix}-title`}><FileUp size={20} aria-hidden="true" /> Import CSV</h2>
          <button type="button" onClick={onClose} aria-label="Close import" title="Close import"><X size={18} /></button>
        </header>

        <label htmlFor={`${prefix}-name`}>Network name</label>
        <input id={`${prefix}-name`} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />

        {['nodes', 'edges'].map((kind) => (
          <fieldset key={kind} className="importFile">
            <legend>{kind === 'nodes' ? 'Nodes' : 'Edges (optional)'}</legend>
            <label htmlFor={`${prefix}-${kind}-file`}>{kind === 'nodes' ? 'Nodes CSV' : 'Edges CSV'}</label>
            <input id={`${prefix}-${kind}-file`} type="file" accept=".csv,text/csv,text/plain"
              aria-describedby={`${prefix}-limits`} aria-invalid={errors[kind].length > 0}
              onChange={(event) => readFile(kind, event.target.files?.[0])} />
            {filenames[kind] && <button type="button" aria-label={`Remove ${kind} file`} title={`Remove ${kind} file`}
              onClick={() => {
                const input = document.getElementById(`${prefix}-${kind}-file`);
                if (input) input.value = '';
                readFile(kind, null);
              }}><X size={16} aria-hidden="true" /></button>}
            {reading[kind] && <p role="status">Reading file...</p>}
            {tables[kind] && <>
              <p className="importCount">{tables[kind].rows.length.toLocaleString()} records</p>
              <div className="importMappings">
                {fields[kind].map((field) => (
                  <label key={field} htmlFor={`${prefix}-${kind}-${field}`}>
                    {field}{required.has(field) ? ' *' : ''}
                    <select id={`${prefix}-${kind}-${field}`} value={mappings[kind][field] || ''}
                      required={required.has(field)} onChange={(event) => {
                        setMappings((current) => ({ ...current, [kind]: { ...current[kind], [field]: event.target.value } }));
                        setErrors((current) => ({ ...current, graph: [] }));
                      }}>
                      <option value="">{required.has(field) ? 'Select column' : 'Not mapped'}</option>
                      {tables[kind].columns.map((column) => <option key={column} value={column}>{column}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </>}
            {errors[kind].length > 0 && <ul role="alert" className="importErrors">
              {errors[kind].map((message, index) => <li key={index}>{message}</li>)}
            </ul>}
          </fieldset>
        ))}

        <p id={`${prefix}-limits`} className="importLimits">5 MiB, 10,000 records, 100 columns per file</p>
        <label className="importDirected" htmlFor={`${prefix}-directed`}>
          <input id={`${prefix}-directed`} type="checkbox" role="switch" checked={directed}
            onChange={(event) => setDirected(event.target.checked)} /> Directed edges
        </label>
        {errors.graph.length > 0 && <ul role="alert" className="importErrors">
          {errors.graph.map((message, index) => <li key={index}>{message}</li>)}
        </ul>}
        <footer className="importActions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={blocked}><Upload size={16} aria-hidden="true" /> Load network</button>
        </footer>
      </form>
    </dialog>
  );
}
