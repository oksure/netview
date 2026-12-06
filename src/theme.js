import {useEffect, useLayoutEffect, useState} from 'react'

const KEY = 'netview-theme'
const ORDER = ['system', 'light', 'dark']
export const themeLabels = {system: '시스템 설정', light: '라이트', dark: '다크'}
const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)')

function savedPreference() {
  try { return ORDER.includes(localStorage.getItem(KEY)) ? localStorage.getItem(KEY) : 'system' } catch { return 'system' }
}

// Canvas drawing cannot read CSS variables, so the resolved token values are passed in.
export function readPalette() {
  const style = getComputedStyle(document.documentElement)
  const token = name => style.getPropertyValue(name).trim()
  return {
    categories: [1, 2, 3, 4, 5, 6].map(i => token(`--cat-${i}`)),
    link: token('--graph-link'), linkDim: token('--graph-link-dim'), linkActive: token('--graph-link-active'),
    label: token('--graph-label'), labelDim: token('--graph-label-dim'), halo: token('--graph-halo'),
    selected: token('--graph-selected'), hover: token('--graph-hover'), pin: token('--graph-pin'),
    font: `${token('--font-sans').split(',')[0] || 'sans-serif'}, sans-serif`,
  }
}

export function useTheme() {
  const [preference, setPreference] = useState(savedPreference)
  const [systemDark, setSystemDark] = useState(() => darkQuery().matches)
  const [palette, setPalette] = useState(readPalette)
  useEffect(() => {
    const query = darkQuery(), change = event => setSystemDark(event.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  const resolved = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved
    setPalette(readPalette())
  }, [resolved])
  // Stored only after the visitor picks a theme; "system" leaves nothing behind.
  function cycle() {
    const next = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length]
    setPreference(next)
    try { next === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, next) } catch { /* private mode */ }
  }
  return {preference, resolved, palette, cycle}
}
