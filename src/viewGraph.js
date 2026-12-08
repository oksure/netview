import {other} from './inquiry.js'

// Line width in px for a weighted edge: square-root scale over the whole graph's positive range,
// so the same weight keeps the same width while the user moves between neighborhoods.
export function weightScale(g){
  let lo=Infinity,hi=-Infinity
  for(const e of g.edges)if(typeof e.weight==='number'&&e.weight>0){lo=Math.min(lo,e.weight);hi=Math.max(hi,e.weight)}
  if(!(hi>0))return null
  const width=w=>typeof w!=='number'?1:w<=0?0.6:hi===lo?1.6:0.7+3.8*Math.sqrt((w-lo)/(hi-lo))
  return {lo,hi,width}
}

export const canShowAll=g=>g.nodes.length<=500 && g.edges.length<=4000

export function projectGraph(g,idx,types,focus,expanded=[],relation=''){
  const accepts=e=>!relation||e.relation===relation
  let omitted=0
  let nodes=g.nodes,edges=relation?g.edges.filter(accepts):g.edges
  if(focus!==null){
    const roots=[focus,...expanded.filter(k=>k!==focus&&idx.nodes.has(k)).slice(0,20)]
    const ids=new Set(roots),skipped=new Set()
    for(const root of roots){
      const peers=new Set(idx.adjacent.get(root).filter(accepts).map(e=>other(e,root)).filter(k=>k!==root))
      let seen=0
      for(const k of peers){if(seen++<80&&ids.size<500)ids.add(k);else skipped.add(k)}
    }
    nodes=[...ids].map(id=>idx.nodes.get(id))
    omitted=[...skipped].filter(k=>!ids.has(k)).length
    // Include ties among neighbors, not just spokes incident to the focus.
    const inside=edges.filter(e=>ids.has(e.source)&&ids.has(e.target))
    // Over the cap, one spoke per (root, neighbour) pair goes first (the focus's, then every
    // expanded root's), so a neighbour behind hundreds of parallel edges cannot starve the others.
    // Then the remaining spokes, then the ties among neighbours.
    const rootSet=new Set(roots),rank=e=>e.source===focus||e.target===focus?0:rootSet.has(e.source)||rootSet.has(e.target)?1:2
    const firsts=new Set(),pairs=new Set()
    for(const e of inside)if(rank(e)<2){const k=e.source<e.target?e.source+'\u0000'+e.target:e.target+'\u0000'+e.source;if(!pairs.has(k)){pairs.add(k);firsts.add(e)}}
    const tier=e=>firsts.has(e)?rank(e):3+rank(e)
    edges=inside.length<=400?inside:[0,1,3,4,5].flatMap(t=>inside.filter(e=>tier(e)===t)).slice(0,400)
    // A neighbour whose only spoke fell past the cap would float unlinked, so it leaves the view too.
    if(edges.length<inside.length){const linked=new Set(roots);for(const e of edges){linked.add(e.source);linked.add(e.target)};const before=nodes.length;nodes=nodes.filter(n=>linked.has(n.id));omitted+=before-nodes.length}
  }
  const scale=weightScale(g)
  return {
    omitted,
    nodes:nodes.map(n=>({id:n.id,label:n.label,type:n.type,color:types.get(n.type),size:4+Math.min(6,Math.sqrt(idx.adjacent.get(n.id).length)/1.6)})),
    links:edges.map(e=>({source:e.source,target:e.target,directed:e.directed??g.directed,value:scale?scale.width(e.weight):1}))
  }
}
