import React, {useEffect, useId, useRef, useState} from 'react';
import {Archive, Download, FileInput, ImageDown, RotateCcw, Save, Table2, Trash2, X} from 'lucide-react';
import {canvasPng, clearSession, downloadBlob, graphCsv, loadSession, readSessionFile,
  readRecipeFile, RecipeError, saveSession, stringifyRecipe, stringifySession, visibleCanvas} from './session.js';
import './session.css';

export default function SessionMenu({graph, getView, onRestore}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''), [error, setError] = useState(false);
  const [recipeConsent, setRecipeConsent] = useState(false);
  const root = useRef(null), trigger = useRef(null), input = useRef(null), locked = useRef(false);
  const importKind = useRef('session');
  const alive = useRef(true), id = useId();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!open) { setRecipeConsent(false); return; }
    function outside(event) { if (!root.current?.contains(event.target)) setOpen(false); }
    function escape(event) {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  async function run(action, success) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setMessage(''); setError(false);
    try {
      await action();
      if (alive.current) setMessage(success);
    } catch (error) {
      // Never echo attacker-controlled input, storage errors, or filenames into the UI.
      const recipeMessages = {
        mismatch: '그래프가 일치하지 않습니다. 파일을 만들 때 사용한 동일한 데이터셋을 먼저 열어 주세요.',
        crypto: 'SHA-256을 사용할 수 없습니다. HTTPS 또는 localhost에서 열어 주세요.',
        invalid: '그래프 제외 리플레이 형식이 아닙니다. 전체 JSON은 리플레이 열기에서 열어 주세요.',
        size: '그래프 제외 리플레이는 1 MiB 이하여야 합니다.',
        recipe: '이 파일에는 그래프가 없습니다. 그래프 제외 파일 열기에서 열어 주세요.',
      };
      if (alive.current) { setError(true); setMessage(error instanceof RecipeError && recipeMessages[error.code]
        ? recipeMessages[error.code] : '작업을 완료하지 못했습니다. 파일 형식과 크기 또는 브라우저 저장 공간을 확인해 주세요.'); }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const downloadText = (source, filename, type) => downloadBlob(new Blob([source], {type}), filename);
  return <div className="sessionMenu" ref={root} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} type="button" className="sessionTrigger" title="세션 및 내보내기" aria-label="세션 및 내보내기"
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}><Archive size={17} aria-hidden="true"/><span>세션</span></button>
    {open && <section className="sessionPanel" id={id} aria-label="세션 및 내보내기">
      <div className="sessionHeading"><strong>세션 및 내보내기</strong><button type="button" title="닫기" aria-label="세션 메뉴 닫기"
        onClick={() => { setOpen(false); trigger.current?.focus(); }}><X size={17} aria-hidden="true"/></button></div>
      <div className="sessionCommands">
        <button type="button" disabled={busy} onClick={() => run(() => downloadText(stringifySession(graph, getView()), 'network-replay.json', 'application/json'), '리플레이를 내보냈습니다.')}><Download size={16}/>리플레이 JSON</button>
        <button type="button" disabled={busy} onClick={() => { importKind.current = 'session'; input.current?.click(); }}><FileInput size={16}/>리플레이 열기</button>
        <input ref={input} type="file" accept=".json,application/json" aria-label="리플레이 JSON 파일" hidden onChange={event => {
          const file = event.target.files?.[0]; event.target.value = '';
          const recipe = importKind.current === 'recipe'; importKind.current = 'session';
          if (file) run(async () => {
            const {graph: restoredGraph, view, sourceKey} = recipe ? await readRecipeFile(file, graph) : await readSessionFile(file);
            if (alive.current) await onRestore({graph: restoredGraph, view, sourceKey});
          }, recipe ? '동일한 그래프를 확인하고 그래프 제외 리플레이를 열었습니다.' : '리플레이를 열었습니다.');
        }}/>
      </div>
      <details className="sessionRecipe" onToggle={event => { if (!event.currentTarget.open) setRecipeConsent(false); }}>
        <summary>그래프 제외 리플레이</summary>
        <p id={`${id}-privacy`}>원본 행, 질문, 답변, 배치는 제외됩니다. 노드 ID와 경로는 남으며, ID 자체가 이름이나 라벨일 수 있습니다. 전체 리플레이의 라벨, 질문, 답변, 배치도 민감할 수 있습니다.</p>
        <label className="sessionConsent"><input type="checkbox" checked={recipeConsent} disabled={busy}
          aria-describedby={`${id}-privacy`} onChange={event => setRecipeConsent(event.target.checked)}/>노드 ID와 경로 포함에 동의</label>
        <div className="sessionCommands">
          <button type="button" disabled={busy || !recipeConsent} onClick={() => run(async () => {
            downloadText(await stringifyRecipe(graph, getView()), 'network-recipe.json', 'application/json');
            setRecipeConsent(false);
          }, '그래프 제외 리플레이를 내보냈습니다. 동일한 데이터셋이 있어야 열 수 있습니다.')}><Download size={16}/>그래프 제외 JSON</button>
          <button type="button" disabled={busy} onClick={() => { importKind.current = 'recipe'; input.current?.click(); }}><FileInput size={16}/>그래프 제외 파일 열기</button>
        </div>
      </details>
      <div className="sessionSectionTitle">이 브라우저의 저장 슬롯</div>
      <div className="sessionCommands">
        <button type="button" disabled={busy} onClick={() => run(() => saveSession(window.localStorage, graph, getView()), '현재 세션을 이 브라우저에 저장했습니다.')}><Save size={16}/>현재 세션 저장</button>
        <button type="button" disabled={busy} onClick={() => run(async () => { const {graph, view, sourceKey} = loadSession(window.localStorage); await onRestore({graph, view, sourceKey}); }, '저장된 세션을 열었습니다.')}><RotateCcw size={16}/>저장된 세션 열기</button>
        <button type="button" disabled={busy} onClick={() => run(() => clearSession(window.localStorage), '브라우저 저장 슬롯을 비웠습니다.')}><Trash2 size={16}/>저장 슬롯 비우기</button>
      </div>
      <div className="sessionSectionTitle">내보내기</div>
      <div className="sessionCommands">
        <button type="button" disabled={busy} onClick={() => run(async () => downloadBlob(await canvasPng(visibleCanvas(), getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || 'white'), 'network-view.png'), '현재 그래프 PNG를 내보냈습니다.')}><ImageDown size={16}/>현재 화면 PNG</button>
        <button type="button" disabled={busy} onClick={() => run(() => downloadText(graphCsv(graph, 'nodes'), 'network-nodes.csv', 'text/csv;charset=utf-8'), '노드 CSV를 내보냈습니다.')}><Table2 size={16}/>노드 CSV</button>
        <button type="button" disabled={busy} onClick={() => run(() => downloadText(graphCsv(graph, 'edges'), 'network-edges.csv', 'text/csv;charset=utf-8'), '엣지 CSV를 내보냈습니다.')}><Table2 size={16}/>엣지 CSV</button>
      </div>
      <div className="sessionStatus" role={error ? 'alert' : 'status'} aria-live="polite">{busy ? '처리 중…' : message}</div>
    </section>}
  </div>;
}
