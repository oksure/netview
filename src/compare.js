// An edge's own direction wins over the graph default (CSV imports may mix both).
export const edgeDirected = (g, edge) => edge.directed ?? g.directed;
// With no edges there is nothing to override the graph default (same rule as inquiry.js).
export const hasDirectedEdge = g => g.edges.length ? g.edges.some(edge => edgeDirected(g, edge)) : !!g.directed;

// Two hops through a hub can reach one node along thousands of routes. Each node keeps at most
// this many proof paths (shortest first) and counts the rest, so memory and the evidence list stay
// bounded while the grouping and the step count stay exact.
export const MAX_PATHS_PER_NODE = 20;

// Keep complete observed simple paths at this deliberately small (1-2 hop) scope.
function pathsFrom(g, center, excluded, direction, hops) {
  const adjacent = new Map(g.nodes.map(node => [node.id, []]));
  const oriented = hasDirectedEdge(g);
  for (const edge of g.edges) {
    if (!adjacent.has(edge.source) || !adjacent.has(edge.target)) continue;
    const directed = edgeDirected(g, edge);
    if (!directed || direction === 'downstream') {
      adjacent.get(edge.source).push({ to: edge.target, edge });
    }
    if (!directed || direction === 'upstream') {
      adjacent.get(edge.target).push({ to: edge.source, edge });
    }
  }
  const found = new Map();
  function visit(id, nodes, edges) {
    if (edges.length === hops) return;
    for (const { to, edge } of adjacent.get(id)) {
      if (nodes.includes(to)) continue;
      const nextNodes = [...nodes, to], nextEdges = [...edges, edge];
      if (!excluded.has(to)) {
        const path = oriented && direction === 'upstream'
          ? { nodes: [...nextNodes].reverse(), edges: [...nextEdges].reverse() }
          : { nodes: nextNodes, edges: nextEdges };
        if (!found.has(to)) found.set(to, { paths: [], total: 0 });
        const entry = found.get(to);
        entry.total += 1;
        if (entry.paths.length < MAX_PATHS_PER_NODE) entry.paths.push(path);
        else {
          // A full list still takes a shorter route in place of its last longer one.
          const longer = entry.paths.findLastIndex(kept => kept.edges.length > path.edges.length);
          if (longer >= 0) entry.paths.splice(longer, 1, path);
        }
      }
      visit(to, nextNodes, nextEdges);
    }
  }
  visit(center, [center], []);
  return found;
}

// A saved comparison (A, B, direction, hops) if it still fits this graph, else the defaults.
export function comparisonState(g, saved) {
  const ids = new Set(g.nodes.map(node => node.id));
  const fallback = { a: g.nodes[0]?.id, b: g.nodes[1]?.id, direction: 'upstream', hops: 1 };
  if (!saved || !ids.has(saved.a) || !ids.has(saved.b) || saved.a === saved.b ||
      !['upstream', 'downstream'].includes(saved.direction) || ![1, 2].includes(saved.hops)) return fallback;
  return { a: saved.a, b: saved.b, direction: saved.direction, hops: saved.hops };
}

export function compareNeighborhoods(g, a, b, { direction = 'upstream', hops = 1 } = {}) {
  if (![1, 2].includes(hops)) throw new RangeError('Choose 1 or up to 2 hops.');
  if (!['upstream', 'downstream'].includes(direction)) throw new RangeError('Unknown direction.');
  const nodes = new Map(g.nodes.map(node => [node.id, node]));
  if (!nodes.has(a) || !nodes.has(b)) throw new RangeError('Choose two existing nodes.');
  if (a === b) throw new RangeError('Choose two different nodes.');
  const excluded = new Set([a, b]);
  const left = pathsFrom(g, a, excluded, direction, hops);
  const right = pathsFrom(g, b, excluded, direction, hops);
  const groups = { aOnly: [], common: [], bOnly: [] };
  // Preserve source node order, independent of traversal or edge order.
  for (const node of g.nodes) {
    const aFound = left.get(node.id), bFound = right.get(node.id);
    const aPaths = aFound?.paths ?? [], bPaths = bFound?.paths ?? [];
    if (!aPaths.length && !bPaths.length) continue;
    const key = aPaths.length && bPaths.length ? 'common' : aPaths.length ? 'aOnly' : 'bOnly';
    groups[key].push({ node, aPaths, bPaths, aTotal: aFound?.total ?? 0, bTotal: bFound?.total ?? 0 });
  }
  return { a, b, hops, direction: hasDirectedEdge(g) ? direction : 'undirected', groups };
}
