export function indexGraph(g) {
  const nodes=new Map(g.nodes.map(n=>[n.id,n]))
  const adjacent=new Map(g.nodes.map(n=>[n.id,[]]))
  for (const e of g.edges) {
    adjacent.get(e.source).push(e)
    if (e.target!==e.source) adjacent.get(e.target).push(e)
  }
  return {nodes,adjacent,directed:g.directed}
}
export const other=(e,id)=>e.source===id?e.target:e.source
export function inquire(idx,id,op){
  const n=idx.nodes.get(id), edges=idx.adjacent.get(id)
  if(!n || !edges) throw Error('노드가 없습니다.')
  if(op==='attributes') return {title:n.label+' · 속성',body:[['ID',id],['유형',n.type],...Object.entries(n.attrs||{})].map(([k,v])=>k+': '+v).join(' / '),refs:['노드 CSV #'+n.row]}
  if(op==='unsupported')return {title:'이 질문은 아직 계산할 수 없습니다.',body:'직접 연결, 연결 방향, 관계 유형, 두 단계 이웃 또는 현재 노드 속성에 대해 질문해 주세요.',refs:[]}
  if(!idx.directed && ['incoming','outgoing'].includes(op))return {title:'방향이 없는 데이터입니다.',body:'들어오는 연결과 나가는 연결을 나눌 수 없습니다.',refs:[]}
  if(op==='twohop'){
    const direct=new Set([id,...edges.map(e=>other(e,id))]), found=new Map()
    const first=new Map(edges.map(e=>[other(e,id),e.row]))
    for(const [via,row] of first)for(const e of idx.adjacent.get(via)){
      const to=other(e,via)
      if(!direct.has(to)&&!found.has(to))found.set(to,[row,e.row])
    }
    const paths=[...found.values()].slice(0,12)
    return {title:'정확히 두 단계 거리 · '+found.size+'개 노드',body:'방향을 구분하지 않은 최단 거리 기준. '+[...found.keys()].slice(0,20).map(k=>idx.nodes.get(k).label).join(', '),refs:paths.map(path=>'엣지 #'+path.join(' → #')),rowIds:[...new Set(paths.flat())]}
  }
  if(!['neighbors','incoming','outgoing','relations'].includes(op))throw Error('지원하지 않는 분석 명령입니다.')
  const selected=edges.filter(e=>op==='incoming'?e.target===id:op==='outgoing'?e.source===id:true)
  const peers=[...new Set(selected.map(e=>other(e,id)).filter(k=>k!==id))]
  const counts=new Map()
  for(const e of selected){const key=e.relation||'유형 미지정';counts.set(key,(counts.get(key)||0)+1)}
  return {title:op==='relations'?'관계 유형 '+counts.size+'종':({neighbors:'직접 연결',incoming:'들어오는 연결',outgoing:'나가는 연결'}[op])+' · 이웃 '+peers.length+'개 / 엣지 '+selected.length+'개',
    body:op==='relations'?[...counts].slice(0,30).map(([k,v])=>k+' '+v+'건').join(' · '):peers.slice(0,25).map(k=>idx.nodes.get(k).label).join(', ')||'다른 노드 없음',refs:selected.slice(0,16).map(e=>'엣지 #'+e.row),rowIds:selected.slice(0,16).map(e=>e.row)}
}
