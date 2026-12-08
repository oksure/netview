export function indexGraph(g) {
  const nodes=new Map(g.nodes.map(n=>[n.id,n]))
  const adjacent=new Map(g.nodes.map(n=>[n.id,[]]))
  for (const e of g.edges) {
    adjacent.get(e.source).push(e)
    if (e.target!==e.source) adjacent.get(e.target).push(e)
  }
  const hasDirection=g.edges.length?g.edges.some(e=>e.directed??g.directed):g.directed
  return {nodes,adjacent,directed:g.directed,hasDirection}
}
export const BLANK_RELATION='(관계 없음)'
export const other=(e,id)=>e.source===id?e.target:e.source
// Saved answers must fit the replay limits in session.js, whatever the labels and attributes hold.
export const ANSWER_TITLE_MAX=2048, ANSWER_BODY_MAX=16384
function clip(text,max){
  if(text.length<=max)return text
  const cut=text.slice(0,max-1)
  return (/[\ud800-\udbff]$/.test(cut)?cut.slice(0,-1):cut)+'…'
}
const fit=answer=>({...answer,title:clip(answer.title,ANSWER_TITLE_MAX),body:clip(answer.body,ANSWER_BODY_MAX)})
const nodeRef=(n,converted)=>(n.rowSource==='edges'?'엣지 ':'노드 ')+(converted?'변환 레코드 #':'CSV #')+n.row
const rowRef=row=>'#'+(Number.isInteger(row)?row:'?')
const yearOperators={gte:(a,b)=>a>=b,gt:(a,b)=>a>b,lte:(a,b)=>a<=b,lt:(a,b)=>a<b,eq:(a,b)=>a===b}
const yearSymbols={gte:'>=',gt:'>',lte:'<=',lt:'<',eq:'='}
function readYear(value){
  if(typeof value==='string' && /^[12]\d{3}$/.test(value.trim()))return Number(value.trim())
  return typeof value==='number' && Number.isInteger(value) && value>=1000 && value<=2999?value:null
}
// Fourth argument is the Worker's deterministic, bounded plan, never model code.
// converted: the rows come from a built-in example, so record numbers are not CSV lines.
export function inquire(idx,id,op,yearFilter,converted=false){return fit(answer(idx,id,op,yearFilter,converted))}
function answer(idx,id,op,yearFilter,converted){
  const n=idx.nodes.get(id), edges=idx.adjacent.get(id)
  if(!n || !edges) throw Error('노드가 없습니다.')
  if(yearFilter!==undefined && (!yearFilter || typeof yearFilter!=='object' || Array.isArray(yearFilter) ||
    Object.keys(yearFilter).sort().join(',')!=='operator,target,year' ||
    !['peer','edge'].includes(yearFilter.target) || !Object.hasOwn(yearOperators,yearFilter.operator) ||
    typeof yearFilter.year!=='number' || readYear(yearFilter.year)===null ||
    !['neighbors','incoming','outgoing'].includes(op)))throw Error('지원하지 않는 연도 조건입니다.')
  if(op==='attributes') return {title:n.label+' 속성',body:[['ID',id],['유형',n.type],...Object.entries(n.attrs||{})].map(([k,v])=>k+': '+v).join(' / '),refs:Number.isInteger(n.row)?[nodeRef(n,converted)]:[]}
  if(op==='unsupported')return {title:'이 질문은 아직 계산할 수 없습니다.',body:'직접 연결, 연결 방향, 관계 유형, 두 단계 이웃 또는 현재 노드 속성에 대해 질문해 주세요.',refs:[]}
  const directional=['incoming','outgoing'].includes(op)
  const ignored=directional?edges.filter(e=>!(e.directed??idx.directed)).length:0
  const directionNote=ignored?'\n이 노드의 무방향 연결 '+ignored+'개는 방향 집계에서 제외했습니다.':''
  if(directional && !idx.hasDirection)return {title:'방향이 없는 데이터입니다.',body:'들어오는 연결과 나가는 연결을 나눌 수 없습니다.'+directionNote,refs:[]}
  if(op==='twohop'){
    const direct=new Set([id,...edges.map(e=>other(e,id))]), found=new Map()
    const first=new Map(edges.map(e=>[other(e,id),e.row]))
    for(const [via,row] of first)for(const e of idx.adjacent.get(via)){
      const to=other(e,via)
      if(!direct.has(to)&&!found.has(to))found.set(to,[row,e.row])
    }
    const paths=[...found.values()].slice(0,12)
    return {title:'정확히 두 단계 거리: '+found.size+'개 노드',body:'방향을 구분하지 않은 최단 거리 기준. '+[...found.keys()].slice(0,20).map(k=>idx.nodes.get(k).label).join(', '),refs:paths.map(path=>'엣지 '+path.map(rowRef).join(' → ')),rowIds:[...new Set(paths.flat().filter(Number.isInteger))]}
  }
  if(!['neighbors','incoming','outgoing','relations'].includes(op))throw Error('지원하지 않는 분석 명령입니다.')
  let selected=edges.filter(e=>!directional || (e.directed??idx.directed) && (op==='incoming'?e.target===id:e.source===id))
  let unknown=0
  if(yearFilter)selected=selected.filter(e=>{
    const peer=other(e,id)
    if(yearFilter.target==='peer' && peer===id)return false
    const value=yearFilter.target==='edge'
      ? Object.hasOwn(e,'year')?e.year:e.attrs?.year
      : idx.nodes.get(peer)?.attrs?.year
    const year=readYear(value)
    if(year===null){unknown++;return false}
    return yearOperators[yearFilter.operator](year,yearFilter.year)
  })
  const peers=[...new Set(selected.map(e=>other(e,id)).filter(k=>k!==id))]
  const counts=new Map()
  for(const e of selected){const key=e.relation||'';counts.set(key,(counts.get(key)||0)+1)}
  const evidence=selected.slice(0,16)
  const peerRefs=yearFilter?.target==='peer'?[...new Set(evidence.map(e=>other(e,id)))].map(k=>idx.nodes.get(k)).filter(n=>Number.isInteger(n.row)).map(n=>nodeRef(n,converted)):[]
  const qualifier=yearFilter?', '+(yearFilter.target==='peer'?'상대 노드':'엣지')+' 연도 '+yearSymbols[yearFilter.operator]+' '+yearFilter.year:''
  const body=op==='relations'?[...counts].slice(0,30).map(([k,v])=>(k||BLANK_RELATION)+' '+v+'건').join(', '):peers.slice(0,25).map(k=>idx.nodes.get(k).label).join(', ')||'다른 노드 없음'
  return {title:(op==='relations'?'관계 유형 '+counts.size+'종':({neighbors:'직접 연결',incoming:'들어오는 연결',outgoing:'나가는 연결'}[op])+': 이웃 '+peers.length+'개 / 엣지 '+selected.length+'개')+qualifier,
    body:body+(unknown?'\n연도 미상 또는 유효하지 않은 연결 '+unknown+'개 제외':'')+directionNote,refs:[...evidence.map(e=>'엣지 '+rowRef(e.row)),...peerRefs],rowIds:evidence.map(e=>e.row).filter(Number.isInteger)}
}
