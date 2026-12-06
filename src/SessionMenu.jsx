import React, {useEffect, useId, useRef, useState} from 'react';
import {Archive, ChevronDown, Download, EyeOff, FileInput, ImageDown, RotateCcw, Save, Table2, Trash2, X} from 'lucide-react';
import {canvasPng, clearSession, downloadBlob, graphCsv, loadSession, readSessionFile,
  readRecipeFile, RecipeError, saveSession, stringifyRecipe, stringifySession, visibleCanvas} from './session.js';
import {cn} from './lib/utils';
import {Button} from './components/ui/button';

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
    // Capture phase: the graph canvas stops a press on a node before it bubbles to document.
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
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
  const item = 'flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] leading-snug text-ink-2 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-wait disabled:opacity-45 [&_svg]:size-4 [&_svg]:flex-none [&_svg]:text-muted-foreground';
  const section = 'px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground';
  return <div className="sessionMenu relative flex-none" ref={root} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <Button ref={trigger} variant="outline" className="sessionTrigger rounded-full bg-background px-3.5" title="세션 및 내보내기" aria-label="세션 및 내보내기"
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}><Archive aria-hidden="true"/><span className="buttonLabel">세션</span></Button>
    {open && <section className="sessionPanel fixed right-3 top-[60px] z-50 max-h-[calc(100dvh-80px)] w-[300px] max-w-[calc(100vw-24px)] overflow-auto rounded-2xl border bg-popover p-1.5 text-left text-foreground shadow-xl animate-in fade-in-0 zoom-in-95 slide-in-from-top-1 sm:absolute sm:right-0 sm:top-[calc(100%+8px)]" id={id} aria-label="세션 및 내보내기">
      <div className="flex items-center justify-between gap-2 py-1 pl-2.5 pr-1"><strong className="text-sm font-semibold">세션 및 내보내기</strong><Button variant="ghost" size="icon-sm" className="rounded-full" title="닫기" aria-label="세션 메뉴 닫기"
        onClick={() => { setOpen(false); trigger.current?.focus(); }}><X aria-hidden="true"/></Button></div>
      <div className="grid gap-px">
        <button type="button" className={item} disabled={busy} onClick={() => run(() => downloadText(stringifySession(graph, getView()), 'network-replay.json', 'application/json'), '리플레이를 내보냈습니다.')}><Download/>리플레이 JSON</button>
        <button type="button" className={item} disabled={busy} onClick={() => { importKind.current = 'session'; input.current?.click(); }}><FileInput/>리플레이 열기</button>
        <input ref={input} type="file" accept=".json,application/json" aria-label="리플레이 JSON 파일" hidden onChange={event => {
          const file = event.target.files?.[0]; event.target.value = '';
          const recipe = importKind.current === 'recipe'; importKind.current = 'session';
          if (file) run(async () => {
            const {graph: restoredGraph, view, sourceKey} = recipe ? await readRecipeFile(file, graph) : await readSessionFile(file);
            if (alive.current) await onRestore({graph: restoredGraph, view, sourceKey});
          }, recipe ? '동일한 그래프를 확인하고 그래프 제외 리플레이를 열었습니다.' : '리플레이를 열었습니다.');
        }}/>
      </div>
      <details className="group/recipe mt-1.5 border-t pt-1.5" onToggle={event => { if (!event.currentTarget.open) setRecipeConsent(false); }}>
        <summary className={cn(item, 'list-none [&::-webkit-details-marker]:hidden')}><EyeOff/><span className="flex-1">그래프 제외 리플레이</span><ChevronDown className="transition-transform group-open/recipe:rotate-180"/></summary>
        <p id={`${id}-privacy`} className="mx-1.5 my-1.5 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-xs leading-relaxed text-warn">원본 행, 질문, 답변, 배치는 제외됩니다. 노드 ID와 경로는 남으며, ID 자체가 이름이나 라벨일 수 있습니다. 전체 리플레이의 라벨, 질문, 답변, 배치도 민감할 수 있습니다.</p>
        <label className="sessionConsent flex cursor-pointer items-start gap-2 px-2.5 py-1.5 text-xs leading-relaxed"><input type="checkbox" className="mt-0.5 size-4 flex-none accent-primary" checked={recipeConsent} disabled={busy}
          aria-describedby={`${id}-privacy`} onChange={event => setRecipeConsent(event.target.checked)}/>노드 ID와 경로 포함에 동의</label>
        <div className="grid gap-px">
          <button type="button" className={item} disabled={busy || !recipeConsent} onClick={() => run(async () => {
            downloadText(await stringifyRecipe(graph, getView()), 'network-recipe.json', 'application/json');
            setRecipeConsent(false);
          }, '그래프 제외 리플레이를 내보냈습니다. 동일한 데이터셋이 있어야 열 수 있습니다.')}><Download/>그래프 제외 JSON</button>
          <button type="button" className={item} disabled={busy} onClick={() => { importKind.current = 'recipe'; input.current?.click(); }}><FileInput/>그래프 제외 파일 열기</button>
        </div>
      </details>
      <div className="mt-1.5 border-t pt-1.5"><div className={section}>이 브라우저의 저장 슬롯</div>
      <div className="grid gap-px">
        <button type="button" className={item} disabled={busy} onClick={() => run(() => saveSession(window.localStorage, graph, getView()), '현재 세션을 이 브라우저에 저장했습니다.')}><Save/>현재 세션 저장</button>
        <button type="button" className={item} disabled={busy} onClick={() => run(async () => { const {graph, view, sourceKey} = loadSession(window.localStorage); await onRestore({graph, view, sourceKey}); }, '저장된 세션을 열었습니다.')}><RotateCcw/>저장된 세션 열기</button>
        <button type="button" className={item} disabled={busy} onClick={() => run(() => clearSession(window.localStorage), '브라우저 저장 슬롯을 비웠습니다.')}><Trash2/>저장 슬롯 비우기</button>
      </div></div>
      <div className="mt-1.5 border-t pt-1.5"><div className={section}>내보내기</div>
      <div className="grid gap-px">
        <button type="button" className={item} disabled={busy} onClick={() => run(async () => downloadBlob(await canvasPng(visibleCanvas(), getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || 'white'), 'network-view.png'), '현재 그래프 PNG를 내보냈습니다.')}><ImageDown/>현재 화면 PNG</button>
        <button type="button" className={item} disabled={busy} onClick={() => run(() => downloadText(graphCsv(graph, 'nodes'), 'network-nodes.csv', 'text/csv;charset=utf-8'), '노드 CSV를 내보냈습니다.')}><Table2/>노드 CSV</button>
        <button type="button" className={item} disabled={busy} onClick={() => run(() => downloadText(graphCsv(graph, 'edges'), 'network-edges.csv', 'text/csv;charset=utf-8'), '엣지 CSV를 내보냈습니다.')}><Table2/>엣지 CSV</button>
      </div></div>
      <div className={cn('sessionStatus mx-1 mb-1 mt-1.5 rounded-lg px-2.5 py-2 text-xs leading-relaxed [overflow-wrap:anywhere] empty:hidden', error ? 'bg-destructive/10 text-destructive' : 'bg-muted text-success')} role={error ? 'alert' : 'status'} aria-live="polite">{busy ? '처리 중…' : message}</div>
    </section>}
  </div>;
}
