import React, {useEffect, useId, useMemo, useRef, useState} from 'react'
import {CornerDownLeft, Search} from 'lucide-react'
import {Kbd} from './components/ui/kbd'

const normalize = text => String(text ?? '').toLowerCase().normalize('NFC')

// Items: {id, group, label, meta?, keys?, icon?, run, words?}. Node items arrive through `nodes`.
export default function CommandPalette({items, nodes, onClose}) {
  const [query, setQuery] = useState(''), [active, setActive] = useState(0)
  const input = useRef(null), list = useRef(null), id = useId()
  useEffect(() => {
    const previous = document.activeElement
    input.current?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [])
  const results = useMemo(() => {
    const q = normalize(query.trim())
    const match = item => !q || normalize(`${item.label} ${item.meta ?? ''} ${item.words ?? ''}`).includes(q)
    // Name matches outrank matches on type or other metadata; the sort is stable within a tier.
    const tier = item => { const l = normalize(item.label); return l.startsWith(q) ? 0 : l.includes(q) ? 1 : 2 }
    const nodeHits = q ? nodes.filter(match).sort((a, b) => tier(a) - tier(b)).slice(0, 40) : nodes.slice(0, 6)
    return [...items.filter(match), ...nodeHits]
  }, [items, nodes, query])
  useEffect(() => setActive(0), [query])
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({block: 'nearest'})
  }, [active])
  function choose(item) { onClose(); item.run() }
  function keyDown(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => Math.min(results.length - 1, i + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (event.key === 'Enter' && results[active]) { event.preventDefault(); choose(results[active]) }
    else if (event.key === 'Tab') event.preventDefault()
  }
  let lastGroup = null
  return <div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/40 px-4 backdrop-blur-[2px] pb-4 pt-[12vh] animate-in fade-in-0" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="flex max-h-[min(560px,76vh)] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border bg-popover text-foreground shadow-2xl animate-in fade-in-0 zoom-in-[0.98] slide-in-from-top-2" role="dialog" aria-modal="true" aria-label="명령과 노드 검색" onKeyDown={keyDown}>
      <div className="flex h-14 flex-none items-center gap-2.5 border-b px-4 text-muted-foreground">
        <Search className="size-4 flex-none" aria-hidden="true"/>
        <input ref={input} className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-faint" value={query} onChange={event => setQuery(event.target.value)} placeholder="노드, 데이터셋, 명령 검색"
          role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${id}-${active}` : undefined} aria-label="명령과 노드 검색"/>
        <Kbd>Esc</Kbd>
      </div>
      <ul className="m-0 list-none overflow-auto p-2" id={`${id}-list`} role="listbox" ref={list} aria-label="검색 결과">
        {results.map((item, index) => {
          const heading = item.group !== lastGroup ? item.group : null
          lastGroup = item.group
          const Icon = item.icon
          return <React.Fragment key={item.id}>
            {heading && <li className="px-2 pb-1 pt-2.5 text-xs font-medium text-muted-foreground" role="presentation">{heading}</li>}
            <li id={`${id}-${index}`} data-index={index} role="option" aria-selected={index === active}
              className="flex min-h-9 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-ink-2 aria-selected:bg-accent aria-selected:text-foreground [&>svg]:size-4 [&>svg]:flex-none [&>svg]:text-muted-foreground" onPointerMove={() => setActive(index)} onClick={() => choose(item)}>
              {Icon ? <Icon aria-hidden="true"/> : <i className="size-2 flex-none rounded-full" style={{background: item.color}} aria-hidden="true"/>}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.meta && <span className="whitespace-nowrap text-xs text-muted-foreground">{item.meta}</span>}
              {item.keys && <Kbd>{item.keys}</Kbd>}
            </li>
          </React.Fragment>
        })}
        {!results.length && <li className="px-6 py-7 text-center text-[13px] text-muted-foreground" role="presentation">일치하는 항목이 없습니다.</li>}
      </ul>
      <div className="flex flex-none gap-4 border-t bg-muted/50 px-4 py-2.5 text-xs text-muted-foreground" aria-hidden="true"><span className="inline-flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> 이동</span><span className="inline-flex items-center gap-1"><Kbd><CornerDownLeft className="size-3"/></Kbd> 실행</span></div>
    </div>
  </div>
}
