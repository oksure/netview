import React, {useEffect, useId, useMemo, useRef, useState} from 'react'
import {CornerDownLeft, Search} from 'lucide-react'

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
  return <div className="paletteScrim" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="palette" role="dialog" aria-modal="true" aria-label="명령과 노드 검색" onKeyDown={keyDown}>
      <div className="paletteSearch">
        <Search size={18} aria-hidden="true"/>
        <input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder="노드, 데이터셋, 명령 검색"
          role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${id}-${active}` : undefined} aria-label="명령과 노드 검색"/>
        <kbd>Esc</kbd>
      </div>
      <ul className="paletteList" id={`${id}-list`} role="listbox" ref={list} aria-label="검색 결과">
        {results.map((item, index) => {
          const heading = item.group !== lastGroup ? item.group : null
          lastGroup = item.group
          const Icon = item.icon
          return <React.Fragment key={item.id}>
            {heading && <li className="paletteGroup" role="presentation">{heading}</li>}
            <li id={`${id}-${index}`} data-index={index} role="option" aria-selected={index === active}
              className="paletteItem" onPointerMove={() => setActive(index)} onClick={() => choose(item)}>
              {Icon ? <Icon size={16} aria-hidden="true"/> : <i className="swatch" style={{background: item.color}} aria-hidden="true"/>}
              <span className="paletteLabel">{item.label}</span>
              {item.meta && <span className="paletteMeta">{item.meta}</span>}
              {item.keys && <kbd>{item.keys}</kbd>}
            </li>
          </React.Fragment>
        })}
        {!results.length && <li className="paletteEmpty" role="presentation">일치하는 항목이 없습니다.</li>}
      </ul>
      <div className="paletteFoot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> 이동</span><span><kbd><CornerDownLeft size={11}/></kbd> 실행</span></div>
    </div>
  </div>
}
