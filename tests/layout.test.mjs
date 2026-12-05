import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createLayoutStore, fixedPositions, geometryFitsViewport, visibleLabelIds} from '../src/layout.js'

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
