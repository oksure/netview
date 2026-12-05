import {other} from './inquiry.js'

export const canShowAll=g=>g.nodes.length<=500 && g.edges.length<=4000

export function projectGraph(g,idx,types,focus,expanded=[],relation=''){
  const accepts=e=>!relation||e.relation===relation
  let nodes=g.nodes,edges=relation?g.edges.filter(accepts):g.edges
  if(focus!==null){
    const roots=[focus,...expanded.filter(k=>k!==focus&&idx.nodes.has(k)).slice(0,20)]
    const ids=new Set(roots)
    for(const root of roots){
      const peers=new Set(idx.adjacent.get(root).filter(accepts).map(e=>other(e,root)))
      for(const k of [...peers].slice(0,80))if(ids.size<500)ids.add(k)
    }
    nodes=[...ids].map(id=>idx.nodes.get(id))
    // Include ties among neighbors, not just spokes incident to the focus.
    const inside=edges.filter(e=>ids.has(e.source)&&ids.has(e.target))
    const incident=e=>e.source===focus||e.target===focus
    edges=inside.length<=400?inside:[...inside.filter(incident),...inside.filter(e=>!incident(e))].slice(0,400)
  }
  return {
    nodes:nodes.map(n=>({id:n.id,label:n.label,type:n.type,color:types.get(n.type),size:4+Math.min(6,Math.sqrt(idx.adjacent.get(n.id).length)/1.6)})),
    links:edges.map(e=>({source:e.source,target:e.target,directed:e.directed??g.directed,value:e.weight>0?Math.min(3,1+Math.log2(e.weight)/2):1}))
  }
}
