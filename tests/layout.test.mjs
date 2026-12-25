import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createLayoutCamera, createLayoutStore, fixedPositions, geometryFitsViewport, normalizeLayoutCamera, normalizeLayoutSnapshot, visibleLabelIds} from '../src/layout.js'

const graph = ids => ({nodes: ids.map(id => ({id, label: id, type: id < 'c' ? 'Women' : 'Events'})), links: ids.length > 1 ? [{source: ids[0], target: ids[1]}] : []})
const position = node => ({x: node.x, y: node.y})

test('circle is deterministic independent of input order, distinct from force seeds', () => {
  const data = graph(['c', 'a', 'b']), store = createLayoutStore()
  const force = store.prepare(data).nodes.map(position)
  const circle = store.prepare(data, 'circle').nodes
  const reversed = fixedPositions([...data.nodes].reverse(), 'circle')
  for (const node of circle) {
    assert.deepEqual(position(node), reversed.get(node.id))
    assert.equal(node.fx, node.x)
    assert.equal(node.fy, node.y)
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y))
  }
  assert.notDeepEqual(circle.map(position), force)
  assert.equal(store.pins.size, 0)
})

test('columns group by type and sort labels, independent of input order', () => {
  const nodes = graph(['d', 'b', 'a', 'c']).nodes
  const positions = fixedPositions(nodes, 'columns')
  assert.deepEqual(positions, fixedPositions([...nodes].reverse(), 'columns'))
  assert.equal(positions.get('a').x, positions.get('b').x)
  assert.equal(positions.get('c').x, positions.get('d').x)
  assert.notEqual(positions.get('a').x, positions.get('c').x)
  assert.ok(positions.get('a').y < positions.get('b').y)
  assert.ok(positions.get('c').y < positions.get('d').y)
})

test('D3 mutation is private; object link endpoints are normalized without mutation', () => {
  const data = graph(['a', 'b'])
  data.links[0].source = data.nodes[0]
  const original = structuredClone(data)
  const prepared = createLayoutStore().prepare(data)
  prepared.nodes[0].x = 999
  prepared.nodes[0].fx = 999
  prepared.links[0].source = prepared.nodes[0]
  assert.deepEqual(data, original)
  assert.equal(prepared.links[0].target, 'b')
})

test('drag pin and unpinned positions survive new graph objects, selection scopes and reentry', () => {
  const store = createLayoutStore(), data = graph(['a', 'b', 'c'])
  const [a, b] = store.prepare(data).nodes
  Object.assign(a, {x: 321, y: -123})
  Object.assign(b, {x: -75, y: 40})
  assert.equal(store.pin(a), 1)
  store.prepare(graph(['b', 'c']))
  const reentry = store.prepare(graph(['a', 'b', 'c']))
  assert.equal(reentry.nodes[0], a)
  assert.equal(reentry.nodes[1], b)
  assert.deepEqual(position(a), {x: 321, y: -123})
  assert.deepEqual(position(b), {x: -75, y: 40})
  assert.equal(a.fx, 321)
  assert.equal(a.fy, -123)
  assert.equal(store.pins.size, 1)
})

test('freeze holds all coordinates; thaw releases only non-user pins', () => {
  const store = createLayoutStore(), data = graph(['a', 'b'])
  const [a, b] = store.prepare(data).nodes
  store.pin(a)
  b.vx = 45
  store.prepare(data, 'force', true)
  assert.equal(b.fx, b.x)
  assert.equal(b.fy, b.y)
  assert.equal(b.vx, 0)
  assert.equal(store.pins.size, 1)
  store.prepare(data, 'force', false)
  assert.equal(a.fx, a.x)
  assert.equal(b.fx, undefined)
  assert.equal(b.fy, undefined)
})

test('layout switches preserve pins and restore the previous force positions', () => {
  const store = createLayoutStore(), data = graph(['a', 'b', 'c'])
  const [a, b] = store.prepare(data).nodes
  Object.assign(a, {x: 10, y: 20})
  Object.assign(b, {x: 30, y: 40})
  store.pin(a)
  store.prepare(data, 'circle')
  assert.deepEqual(position(a), {x: 10, y: 20})
  assert.notDeepEqual(position(b), {x: 30, y: 40})
  store.prepare(data, 'columns')
  store.prepare(data, 'force')
  assert.deepEqual(position(a), {x: 10, y: 20})
  assert.deepEqual(position(b), {x: 30, y: 40})
  assert.equal(b.fx, undefined)
})

test('dragging in circle/columns records user pins; unpin returns to deterministic slot', () => {
  for (const mode of ['circle', 'columns']) {
    const store = createLayoutStore(), data = graph(['a', 'b', 'c'])
    const [a] = store.prepare(data, mode).nodes, original = position(a)
    Object.assign(a, {x: 765, y: 432})
    store.pin(a)
    store.prepare(data, mode)
    assert.deepEqual(position(a), {x: 765, y: 432})
    assert.equal(store.togglePin('a'), 0)
    assert.deepEqual(position(a), original)
    assert.equal(a.fx, a.x)
  }
})

test('unpin all includes hidden nodes; while frozen it keeps temporary holds until thaw', () => {
  const store = createLayoutStore(), data = graph(['a', 'b'])
  const [a, b] = store.prepare(data).nodes
  store.pin(a)
  store.pin(b)
  store.prepare(graph(['b']), 'force', true)
  assert.equal(store.unpinAll(), 0)
  assert.equal(a.fx, a.x)
  assert.equal(b.fx, b.x)
  store.prepare(data, 'force', false)
  assert.equal(a.fx, undefined)
  assert.equal(b.fx, undefined)
})

test('selected pin toggles rather than accumulating and missing selection is a no-op', () => {
  const store = createLayoutStore()
  store.prepare(graph(['a']))
  assert.equal(store.togglePin('a'), 1)
  assert.equal(store.togglePin('a'), 0)
  assert.equal(store.togglePin('missing'), 0)
})

test('new workspace store forgets positions and pins even for identical node IDs', () => {
  const data = graph(['a', 'b']), old = createLayoutStore(), fresh = createLayoutStore()
  const [a] = old.prepare(data).nodes
  Object.assign(a, {x: 9999, y: 9999})
  old.pin(a)
  const [replacement] = fresh.prepare(data).nodes
  assert.equal(fresh.pins.size, 0)
  assert.notEqual(replacement, a)
  assert.notDeepEqual(position(replacement), position(a))
})

test('77-node seeds are compact and every fixed layout has distinct finite coordinates', () => {
  const data = graph(Array.from({length: 77}, (_, i) => String(i)))
  const seeds = createLayoutStore().prepare(data).nodes
  assert.ok(seeds.every(node => Math.hypot(node.x, node.y) < 110))
  for (const mode of ['circle', 'columns']) {
    const positions = [...fixedPositions(data.nodes, mode).values()]
    assert.equal(new Set(positions.map(p => JSON.stringify(p))).size, 77)
    assert.ok(positions.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
  }
})

test('crowded labels suppress overlaps while retaining selected/hovered labels at any zoom', () => {
  const nodes = [{id: 'a', x: 0, y: 0}, {id: 'b', x: 2, y: 0}, {id: 'c', x: 2000, y: 0}]
  for (const scale of [0.25, 1, 4]) {
    const visible = visibleLabelIds(nodes, scale, () => 60, new Set(['b']))
    assert.deepEqual([...visible].sort(), ['b', 'c'])
  }
})

test('empty and singleton datasets have finite deterministic layouts', () => {
  for (const mode of ['force', 'circle', 'columns']) {
    assert.deepEqual(createLayoutStore().prepare(graph([]), mode), {nodes: [], links: []})
    const [node] = createLayoutStore().prepare(graph(['a']), mode).nodes
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y))
  }
})

test('viewport checks include node geometry and detect post-warmup expansion on mobile and desktop', () => {
  for (const [width, height] of [[390, 420], [800, 600]]) {
    const project = (x, y) => ({x: width / 2 + x, y: height / 2 + y})
    const nodes = [{x: 0, y: 0, size: 10}]
    assert.equal(geometryFitsViewport(nodes, width, height, 1, project), true)
    nodes[0].y = height / 2 - 2
    assert.equal(geometryFitsViewport(nodes, width, height, 1, project), false)
    nodes[0].y = 0
    nodes[0].x = width / 2 - 2
    assert.equal(geometryFitsViewport(nodes, width, height, 1, project), false)
    nodes[0].x = -width
    assert.equal(geometryFitsViewport(nodes, width, height, 1, project), false)
  }
})

test('JSON snapshots roundtrip positions, explicit pins and camera without D3 objects or input mutation', () => {
  const data = graph(['b', 'a', 'c']), original = structuredClone(data), store = createLayoutStore()
  const [b, a, c] = store.prepare(data).nodes
  Object.assign(a, {x: 123.456789, y: -987.654321, vx: 8, vy: -6})
  Object.assign(b, {x: -25, y: 0})
  Object.assign(c, {x: 50, y: 75})
  store.pin(a)
  const camera = {x: 432.125, y: -21.5, k: 2.75}
  const saved = JSON.parse(JSON.stringify(store.snapshot(camera))), copy = structuredClone(saved)
  assert.deepEqual(saved, {version: 1, nodes: [
    {id: 'a', x: a.x, y: a.y, pinned: true},
    {id: 'b', x: b.x, y: b.y, pinned: false},
    {id: 'c', x: c.x, y: c.y, pinned: false},
  ], camera})
  Object.freeze(saved.nodes[0])
  Object.freeze(saved.nodes)
  Object.freeze(saved.camera)
  Object.freeze(saved)
  const replay = createLayoutStore(saved), restored = replay.prepare(data)
  assert.deepEqual(replay.snapshot(camera), saved)
  assert.deepEqual(data, original)
  assert.equal(restored.nodes[1].fx, a.x)
  assert.equal(restored.nodes[0].fx, undefined)
  assert.equal(restored.nodes[1].vx, 0)
  restored.nodes[0].x = 999
  assert.deepEqual(saved, copy)
})

test('snapshots are detached plain data, not canonical nodes, pins or camera references', () => {
  const store = createLayoutStore(), [a] = store.prepare(graph(['a'])).nodes
  store.pin(a)
  const camera = {x: 10, y: 20, k: 3}, saved = store.snapshot(camera)
  saved.nodes[0].x = 12345
  saved.nodes[0].pinned = false
  saved.camera.x = 99
  assert.notEqual(a.x, 12345)
  assert.equal(store.pins.size, 1)
  assert.equal(camera.x, 10)
  assert.deepEqual(Object.keys(saved.nodes[0]).sort(), ['id', 'pinned', 'x', 'y'])
})

test('snapshot distinguishes user pins from freeze and fixed-layout holds', () => {
  for (const mode of ['force', 'circle', 'columns']) {
    const store = createLayoutStore(), data = graph(['a', 'b'])
    const [a] = store.prepare(data, mode, true).nodes
    store.pin(a)
    const saved = store.snapshot(), replay = createLayoutStore(JSON.parse(JSON.stringify(saved)))
    const [ra, rb] = replay.prepare(data, mode, true).nodes
    assert.deepEqual(replay.snapshot(), saved)
    assert.equal(ra.fx, ra.x)
    assert.equal(rb.fx, rb.x)
    assert.equal(replay.pins.size, 1)
    replay.prepare(data, 'force', false)
    assert.equal(ra.fx, ra.x)
    assert.equal(rb.fx, undefined)
  }
})

test('fixed-layout replay keeps saved force positions for a later switch back', () => {
  for (const mode of ['circle', 'columns']) {
    const store = createLayoutStore(), data = graph(['a', 'b', 'c'])
    const [a, b] = store.prepare(data).nodes
    Object.assign(a, {x: -125.5, y: 90.25})
    Object.assign(b, {x: 80, y: -5})
    store.pin(a)
    store.prepare(data, mode)
    const saved = JSON.parse(JSON.stringify(store.snapshot())), replay = createLayoutStore(saved)
    replay.prepare(data, mode)
    assert.deepEqual(replay.snapshot(), saved)
    const [ra, rb] = replay.prepare(data, 'force').nodes
    assert.deepEqual(position(ra), {x: -125.5, y: 90.25})
    assert.deepEqual(position(rb), {x: 80, y: -5})
    assert.equal(rb.fx, undefined)
  }
})

test('scope-limited replay retains unseen positions and pins until nodes reenter', () => {
  const saved = {version: 1, nodes: [
    {id: 'a', x: 123, y: -45, pinned: true},
    {id: 'b', x: 67, y: 89, pinned: false},
  ], camera: null}
  const replay = createLayoutStore(saved)
  replay.prepare(graph(['b']))
  assert.equal(replay.pins.size, 1)
  assert.deepEqual(replay.snapshot(), saved)
  const [a, b, c] = replay.prepare(graph(['a', 'b', 'c'])).nodes
  assert.deepEqual(position(a), {x: 123, y: -45})
  assert.equal(a.fx, 123)
  assert.deepEqual(position(b), {x: 67, y: 89})
  assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y))
  replay.prepare(graph(['c']))
  assert.equal(replay.snapshot().nodes.length, 3)
})

test('clearing pins before hidden nodes reenter does not resurrect saved pins', () => {
  const replay = createLayoutStore({version: 1, nodes: [{id: 'a', x: 100, y: 200, pinned: true}]})
  replay.prepare(graph(['b']))
  replay.unpinAll()
  assert.equal(replay.snapshot().nodes.find(node => node.id === 'a').pinned, false)
  const [a] = replay.prepare(graph(['a'])).nodes
  assert.equal(a.fx, undefined)
  assert.equal(replay.pins.size, 0)
})

test('unpinning a replayed fixed-layout pin returns to its deterministic slot', () => {
  for (const mode of ['circle', 'columns']) {
    const data = graph(['a', 'b']), saved = {version: 1, nodes: [{id: 'a', x: 100, y: 200, pinned: true}]}
    const replay = createLayoutStore(saved), [a] = replay.prepare(data, mode).nodes
    replay.togglePin('a')
    assert.deepEqual(position(a), fixedPositions(data.nodes, mode).get('a'))
  }
})

test('invalid snapshots and coordinates fail closed without poisoning force seeds', () => {
  for (const value of [null, undefined, false, [], {}, {version: 2, nodes: []}, {version: 1, nodes: {}}]) {
    assert.equal(normalizeLayoutSnapshot(value), null)
    assert.deepEqual(createLayoutStore(value).prepare(graph(['a'])), createLayoutStore().prepare(graph(['a'])))
  }
  const invalid = [NaN, Infinity, -Infinity, 1e308, -1e308, 1e6 + 1, -1e6 - 1, '10', null, {}, []]
  const entries = invalid.flatMap((value, i) => [
    {id: `x${i}`, x: value, y: 0, pinned: true},
    {id: `y${i}`, x: 0, y: value, pinned: true},
  ])
  const saved = {version: 1, nodes: [...entries, null, {}, {id: 1, x: 0, y: 0},
    {id: 'valid', x: -1e6, y: 1e6, pinned: true},
    {id: 'valid', x: 99, y: 99, pinned: false}], camera: {x: 0, y: 0, k: Infinity}}
  const normalized = normalizeLayoutSnapshot(saved)
  assert.deepEqual(normalized, {version: 1, nodes: [{id: 'valid', x: -1e6, y: 1e6, pinned: true}], camera: null})
  const replay = createLayoutStore(saved), prepared = replay.prepare(graph(entries.map(node => node.id)))
  assert.ok(prepared.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)))
})

test('normalization drops incomplete force coordinates and never coerces a pin flag', () => {
  const saved = normalizeLayoutSnapshot({version: 1, nodes: [
    {id: '__proto__', x: 1, y: 2, pinned: 'true', forceX: 1, forceY: Infinity},
    {id: 'constructor', x: 3, y: 4, pinned: true, forceX: 5, forceY: 6, fx: 100, vx: 99},
    {id: 'partial', x: 7, y: 8, forceX: 9},
  ]})
  assert.deepEqual(saved.nodes, [
    {id: '__proto__', x: 1, y: 2, pinned: false},
    {id: 'constructor', x: 3, y: 4, pinned: true, forceX: 5, forceY: 6},
    {id: 'partial', x: 7, y: 8, pinned: false},
  ])
})

test('camera rejects nonfinite, extreme and coerced values but accepts renderer zoom limits', () => {
  for (const k of [0.01, 1, 1000]) assert.deepEqual(normalizeLayoutCamera({x: 0, y: 1, k}), {x: 0, y: 1, k})
  for (const k of [0, -1, 0.009, 1001, 1e308, Infinity, NaN, '2', null]) {
    assert.equal(normalizeLayoutCamera({x: 0, y: 0, k}), null)
  }
  for (const x of [Infinity, NaN, 1e308, -1e308, 1e6 + 1, '1']) {
    assert.equal(normalizeLayoutCamera({x, y: 0, k: 1}), null)
    assert.equal(normalizeLayoutCamera({x: 0, y: x, k: 1}), null)
  }
})

function mockCamera(width, height, ratio) {
  let center = {x: 0, y: 0}, scale = 1
  const calls = []
  return {
    calls,
    zoom(k, duration) {
      if (k === undefined) return scale
      calls.push(['zoom', k, duration])
      scale = k
    },
    centerAt(x, y, duration) {
      if (x === undefined) return {...center}
      calls.push(['centerAt', x, y, duration])
      center = {x, y}
    },
    project(x, y) { return {x: (width / 2 + (x - center.x) * scale) * ratio, y: (height / 2 + (y - center.y) * scale) * ratio} },
  }
}

test('camera replay is graph-space portable across mobile/desktop and pixel ratios', () => {
  const saved = {x: 175.25, y: -81.5, k: 2.125}
  for (const [width, height, ratio] of [[390, 420, 3], [1440, 900, 1], [800, 600, 2]]) {
    const fg = mockCamera(width, height, ratio), camera = createLayoutCamera(saved)
    assert.deepEqual(camera.snapshot(null), saved)
    camera.resize()
    assert.equal(camera.pendingFit, false)
    assert.equal(camera.automaticFit, false)
    camera.restore(fg)
    assert.deepEqual(fg.calls, [['zoom', saved.k, 0], ['centerAt', saved.x, saved.y, 0]])
    assert.deepEqual(fg.project(saved.x, saved.y), {x: width * ratio / 2, y: height * ratio / 2})
    assert.deepEqual(camera.snapshot(fg), saved)
    camera.restore(fg)
    camera.resize()
    assert.equal(fg.calls.length, 2)
    assert.equal(camera.pendingFit, false)
    assert.equal(camera.automaticFit, false)
  }
})

test('camera getter captures live pan/zoom and a mode change may explicitly request fit', () => {
  const fg = mockCamera(800, 600, 1), camera = createLayoutCamera({x: 25, y: 30, k: 2})
  camera.restore(fg)
  camera.stop()
  fg.centerAt(-200, 300)
  fg.zoom(4)
  assert.deepEqual(camera.snapshot(fg), {x: -200, y: 300, k: 4})
  camera.resize()
  assert.equal(camera.pendingFit, false)
  camera.reset()
  assert.equal(camera.pendingFit, true)
  assert.equal(camera.automaticFit, true)
  camera.stop()
  assert.equal(camera.pendingFit, false)
  assert.equal(camera.automaticFit, false)
})

test('explicit fit/gesture before the ready frame cancels pending camera replay', () => {
  const fg = mockCamera(800, 600, 1), camera = createLayoutCamera({x: 25, y: 30, k: 2})
  camera.restore(null)
  camera.stop()
  camera.restore(fg)
  assert.deepEqual(fg.calls, [])
  assert.deepEqual(camera.snapshot(fg), {x: 0, y: 0, k: 1})
})

test('missing or invalid cameras keep normal initial fit and wait for a real viewport', () => {
  for (const value of [null, undefined, {x: Infinity, y: 0, k: 1}, {x: 0, y: 0, k: 0}]) {
    const fg = mockCamera(800, 600, 1), camera = createLayoutCamera(value)
    assert.equal(camera.pendingFit, true)
    assert.equal(camera.automaticFit, true)
    assert.equal(camera.snapshot(fg), null)
    camera.restore(null)
    assert.equal(camera.snapshot(fg), null)
    camera.restore(fg)
    assert.deepEqual(camera.snapshot(fg), {x: 0, y: 0, k: 1})
    camera.pendingFit = false
    camera.resize()
    assert.equal(camera.pendingFit, true)
    assert.deepEqual(fg.calls, [])
  }
})

test('hidden nodes saved after a fixed-to-force switch restore at their force position', () => {
  const saved = {version: 1, nodes: [
    {id: 'a', x: 0, y: 0, pinned: false},
    {id: 'b', x: 77.9, y: 45, pinned: false, forceX: 9800, forceY: 1},
  ], camera: null}
  const replay = createLayoutStore(saved)
  replay.prepare(graph(['a']), 'circle')
  replay.prepare(graph(['a']), 'force')
  const resaved = JSON.parse(JSON.stringify(replay.snapshot()))
  assert.deepEqual(resaved.nodes.find(node => node.id === 'b'), {id: 'b', x: 9800, y: 1, pinned: false})
  const [, b] = createLayoutStore(resaved).prepare(graph(['a', 'b'])).nodes
  assert.deepEqual(position(b), {x: 9800, y: 1})
})

test('a view gets the same fixed places again after other neighbours were visited', () => {
  for (const mode of ['circle', 'columns']) {
    const store = createLayoutStore(), view = graph(['a', 'b', 'c'])
    const places = data => new Map(store.prepare(data, mode).nodes.map(node => [node.id, position(node)]))
    const before = places(view)
    places(graph(['b', 'd', 'e', 'f']))
    assert.deepEqual(places(view), before)
  }
})

test('Back through a snapshot gives the fixed places of its own view, and the force places in force mode', () => {
  const view = graph(['a', 'b', 'c']), other = graph(['b', 'd', 'e', 'f'])
  const places = nodes => nodes.map(position)
  for (const mode of ['circle', 'columns']) {
    const store = createLayoutStore(), force = places(store.prepare(view).nodes)
    const before = places(store.prepare(view, mode).nodes)
    store.prepare(other, mode)
    const saved = store.snapshot()
    assert.deepEqual(places(createLayoutStore(saved).prepare(view, mode).nodes), before)
    assert.deepEqual(places(createLayoutStore(saved).prepare(view, 'force').nodes), force)
  }
})
