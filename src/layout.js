const coordinates = ['x', 'y', 'vx', 'vy', 'fx', 'fy']
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const endpoint = value => typeof value === 'object' ? String(value.id) : String(value)
const point = node => ({x: node.x ?? 0, y: node.y ?? 0})

export function fixedPositions(nodes, mode) {
  const sorted = [...nodes].sort((a, b) => compare(String(a.type ?? a.group ?? ''), String(b.type ?? b.group ?? '')) || compare(String(a.label ?? a.name ?? a.id), String(b.label ?? b.name ?? b.id)) || compare(a.id, b.id))
  const positions = new Map()
  if (mode === 'columns') {
    const groups = new Map()
    for (const node of sorted) {
      const key = String(node.type ?? node.group ?? '')
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(node)
    }
    const height = Math.max(0, ...[...groups.values()].map(group => (group.length - 1) * 34))
    const spacing = Math.max(220, height * 0.55)
    ;[...groups.values()].forEach((group, column) => group.forEach((node, row) => {
      positions.set(node.id, {x: (column - (groups.size - 1) / 2) * spacing, y: (row - (group.length - 1) / 2) * 34})
    }))
  } else {
    const radius = sorted.length > 1 ? Math.max(90, sorted.length * 4.5) : 0
    sorted.forEach((node, i) => {
      const angle = i * Math.PI * 2 / sorted.length - Math.PI / 2
      positions.set(node.id, {x: Math.cos(angle) * radius, y: Math.sin(angle) * radius})
    })
  }
  return positions
}

// Canonical node objects outlive scope changes. D3 may mutate these, never input data.
export function createLayoutStore() {
  const nodes = new Map(), pins = new Map(), force = new Map()
  let mode = 'force', frozen = false, fixed = new Map()

  function constrain(node) {
    const pos = pins.get(node.id) ?? (mode !== 'force' ? fixed.get(node.id) : null)
    if (pos) Object.assign(node, pos)
    if (pos || frozen) {
      node.fx = node.x
      node.fy = node.y
      node.vx = node.vy = 0
    } else {
      delete node.fx
      delete node.fy
    }
  }

  return {
    nodes,
    pins,
    prepare(data, nextMode = 'force', nextFrozen = false) {
      if (mode === 'force') for (const node of nodes.values()) force.set(node.id, point(node))
      const previousMode = mode
      const added = data.nodes.filter(node => !nodes.has(node.id))
      const seeds = fixedPositions([...nodes.values(), ...added], 'circle')
      const indices = new Map([...seeds.keys()].map((id, i) => [id, i]))
      for (const original of data.nodes) {
        let node = nodes.get(original.id)
        if (!node) {
          const i = indices.get(original.id), radius = 12 * Math.sqrt(i + 0.5), angle = i * Math.PI * (3 - Math.sqrt(5))
          node = {...original, x: radius * Math.cos(angle), y: radius * Math.sin(angle), vx: 0, vy: 0}
          for (const key of ['fx', 'fy']) delete node[key]
          nodes.set(node.id, node)
        } else {
          for (const [key, value] of Object.entries(original)) {
            if (!coordinates.includes(key) && !key.startsWith('__')) node[key] = value
          }
        }
      }
      mode = nextMode
      frozen = nextFrozen
      fixed = fixedPositions([...nodes.values()], mode)
      for (const node of nodes.values()) {
        if (mode === 'force' && previousMode !== 'force') {
          Object.assign(node, force.get(node.id) ?? seeds.get(node.id))
          node.vx = node.vy = 0
        }
        constrain(node)
      }
      return {
        nodes: data.nodes.map(node => nodes.get(node.id)),
        links: data.links.map(link => ({...link, source: endpoint(link.source), target: endpoint(link.target)})),
      }
    },
    pin(node) {
      pins.set(node.id, point(node))
      constrain(node)
      return pins.size
    },
    togglePin(id) {
      const node = nodes.get(id)
      if (!node) return pins.size
      if (pins.has(id)) pins.delete(id)
      else pins.set(id, point(node))
      constrain(node)
      return pins.size
    },
    unpinAll() {
      pins.clear()
      for (const node of nodes.values()) constrain(node)
      return 0
    },
  }
}

// Label boxes use graph coordinates; margins and text remain constant on screen.
export function visibleLabelIds(nodes, scale, measure, priority = new Set()) {
  const boxes = [], visible = new Set(), zoom = Math.max(scale, 0.01)
  const sorted = [...nodes].sort((a, b) => Number(priority.has(b.id)) - Number(priority.has(a.id)) || compare(a.id, b.id))
  for (const node of sorted) {
    const width = measure(node) / zoom, height = 15 / zoom
    const x = node.x ?? 0, y = (node.y ?? 0) + Number(node.size ?? 5) + 3 / zoom
    const box = {left: x - width / 2 - 3 / zoom, right: x + width / 2 + 3 / zoom, top: y, bottom: y + height}
    if (!priority.has(node.id) && boxes.some(b => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top)) continue
    visible.add(node.id)
    boxes.push(box)
  }
  return visible
}

export function geometryFitsViewport(nodes, width, height, scale, project) {
  return nodes.every(node => {
    const {x, y} = project(node.x, node.y)
    const radius = (Number(node.size ?? 5) + 3) * scale + 4
    return Number.isFinite(x) && Number.isFinite(y) && x - radius >= 0 && x + radius <= width && y - radius >= 0 && y + radius <= height
  })
}
