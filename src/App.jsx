import React,{useMemo,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Network,Upload,Search,Waypoints,ArrowUpRight,ArrowLeft,LocateFixed,Table2,Sparkles,ArrowUp,Database,Layers,ChevronRight,Focus,SlidersHorizontal,Pause,Play,Pin,PinOff,Tags,BookOpen,GitBranch,Minus,Link2,GitCompare} from 'lucide-react'
import ForceGraphCanvas from './ForceGraphCanvas'
import Import from './Import'
import SessionMenu from './SessionMenu'
import {canonicalSourceKey} from './session'
import Compare from './Compare'
import ModelDemo from './ModelDemo'
import CloudMenu from '../cloud/CloudMenu'
import {sampleView,sampleLink} from './share'
import {catalog} from './datasets'
import {canShowAll,projectGraph} from './viewGraph'
import {indexGraph,inquire,other} from './inquiry'
import './style.css'
import './layoutbar.css'

const colors=['#378c78','#cd795d','#688dcc','#a081aa','#aa8b43','#699eaa']
const fmt=v=>String(v??'')
function Workspace({g,open,entry,choose,local,restored={},onRestore}){
 const initial=entry?.key==='lesmis'?(g.nodes.find(n=>n.label==='Valjean')?.id??g.nodes[0].id):g.nodes[0].id
 const [path,setPath]=useState(restored.path?.length?restored.path:[initial]),[query,search]=useState(''),[tab,selectTab]=useState('map'),[fit,setFit]=useState(0)
 const [scope,setScope]=useState(canShowAll(g)?(restored.scope??(entry?'all':'ego')):'ego'),[mode,setMode]=useState(restored.mode??'force'),[frozen,freeze]=useState(restored.frozen??false)
 const [unpin,clearPins]=useState(0),[pin,togglePin]=useState(0),[pins,countPins]=useState(0),[labels,setLabels]=useState(restored.labels??true)
 const [question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[answers,setAnswers]=useState(()=>new Map(restored.answers??[])),[warning,setWarning]=useState('')
 const [expanded,setExpanded]=useState(restored.expanded??[]),[relation,filterRelation]=useState(restored.relation??''),[peerLimit,morePeers]=useState(40),[nodeLimit,moreNodes]=useState(80)
 const [aiAllowed,setAllowed]=useState(restored.aiAllowed??true),[linkStatus,setLinkStatus]=useState('')
 const [camera,setCamera]=useState({rev:0,snapshot:restored.layout})
 const lock=useRef(false),layoutRef=useRef(null),history=useRef([]),active=useRef(null)
 const idx=useMemo(()=>indexGraph(g),[g]), id=path.at(-1), node=idx.nodes.get(id), rows=idx.adjacent.get(id)
 active.current=id
 const visibleRows=useMemo(()=>relation?rows.filter(e=>e.relation===relation):rows,[rows,relation])
 const peers=useMemo(()=>[...new Set(visibleRows.map(e=>other(e,id)).filter(k=>k!==id))],[visibleRows,id])
 const relations=useMemo(()=>[...new Set(g.edges.map(e=>e.relation).filter(Boolean))].sort(),[g])
 const types=useMemo(()=>new Map([...new Set(g.nodes.map(n=>n.type))].map((t,i)=>[t,colors[i%colors.length]])),[g])
 const weighted=useMemo(()=>g.edges.some(e=>typeof e.weight==='number'),[g])
 const directions=useMemo(()=>new Set(g.edges.map(e=>e.directed??g.directed)),[g])
 const directionLabel=directions.size>1?'혼합 방향':((directions.values().next().value??g.directed)?'방향 그래프':'무방향 그래프')
 const graphFocus=scope==='all'?null:id
 const graph=useMemo(()=>projectGraph(g,idx,types,graphFocus,expanded,relation),[g,idx,types,graphFocus,expanded,relation])
 const filtered=useMemo(()=>g.nodes.filter(n=>(n.label+' '+n.id).toLowerCase().includes(query.toLowerCase())),[g,query])
 const [rowLimit,moreRows]=useState(40)
 function getView(){return {path,scope,mode,frozen,labels,expanded,relation,aiAllowed,answers:[...answers],layout:layoutRef.current?.()??null}}
 function go(to){
   if(to===id||!idx.nodes.has(to))return
   history.current[path.length-1]={scope,mode,frozen,labels,expanded,relation,layout:layoutRef.current?.()}
   if(path.length>=100){history.current.shift();setPath([...path.slice(1),to])}else setPath([...path,to])
   setExpanded([]);setQuestion('');setWarning('');moreRows(40);morePeers(40);setLinkStatus('')
 }
 function back(target=path.length-2){
   if(target<0||target>=path.length-1)return
   const prev=history.current[target]
   if(prev){setScope(prev.scope);setMode(prev.mode);freeze(prev.frozen);setLabels(prev.labels);setExpanded(prev.expanded);filterRelation(prev.relation);setCamera(c=>({rev:c.rev+1,snapshot:prev.layout}))}
   else setExpanded([])
   history.current.length=target;setPath(path.slice(0,target+1));setQuestion('');setWarning('');moreRows(40);morePeers(40);setLinkStatus('')
 }
 function branch(k){setScope('ego');setExpanded(xs=>xs.includes(k)?xs.filter(x=>x!==k):[...xs,k].slice(0,20))}
 async function shareSample(){try{await navigator.clipboard.writeText(sampleLink(window.location,entry,id,scope));setLinkStatus('복사됨')}catch{setLinkStatus(sampleLink(window.location,entry,id,scope))}}
 async function ask(q){
   if(!aiAllowed||lock.current||!q.trim())return;lock.current=true;setBusy(true);setWarning('')
   try {
     const r=await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q.trim()}),signal:AbortSignal.timeout(35000)})
     if(!r.ok)throw Error(r.status===429?'오늘의 AI 체험 한도에 도달했습니다. 그래프 탐색은 계속할 수 있습니다.':'AI에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
     const {op,yearFilter}=await r.json();const result=inquire(idx,id,op,yearFilter)
     setAnswers(prev=>new Map(prev).set(id,{...result,q,plan:yearFilter?{op,yearFilter}:{op}}));if(active.current===id)setQuestion('')
   } catch(e){if(active.current===id)setWarning(e.message)}finally{lock.current=false;setBusy(false)}
 }
 const answer=answers.get(id)
 function recompute(){if(!answer?.plan)return;const {op,yearFilter}=answer.plan
   const result=inquire(idx,id,op,yearFilter);setAnswers(prev=>new Map(prev).set(id,{...answer,...result}));setWarning('같은 데이터와 조건으로 다시 계산했습니다.')}
 return <>
 <header><a className="logo" href="./"><span><Network size={23}/></span>NetView <small>LAB</small></a><div className="dataActions">{import.meta.env.VITE_PRIVATE_PROJECTS==='true'&&<CloudMenu getSnapshot={()=>({graph:g,view:getView()})} onRestore={onRestore}/>}<SessionMenu graph={g} getView={getView} onRestore={onRestore}/><label className="datasetPicker"><BookOpen size={15}/><select aria-label="데이터셋 선택" value={entry?.key??'local'} onChange={e=>choose(e.target.value)}>{catalog.map(c=><option key={c.key} value={c.key}>{c.graph.name}</option>)}{local&&<option value="local">{local.name} (내 CSV)</option>}</select></label><button className="primary" onClick={open}><Upload size={16}/> CSV 열기</button></div></header>
 <main>
 <aside className="library"><div className="overline"><Database size={14}/> DATASET</div><h2>{g.name}</h2><p className="muted">{entry?'예제':'로컬 CSV'} · {directionLabel} {entry?.url&&<a href={entry.url} target="_blank" rel="noreferrer">출처 ↗</a>}</p>
 {entry&&entry.key!=='orbit'&&<a className="notice" href="/dataset-notices.txt" target="_blank" rel="noreferrer">데이터 설명 및 라이선스</a>}
 <a className="notice" href="/about.html" target="_blank" rel="noreferrer">데이터 처리 및 사용 안내</a>
 <div className="numbers"><div><b>{g.nodes.length.toLocaleString()}</b><span>Nodes</span></div><div><b>{g.edges.length.toLocaleString()}</b><span>Edges</span></div></div>
 <div className="indexHead"><span>노드 목록</span><span className="muted">{g.nodes.length}</span></div><label className="search"><Search size={16}/><input value={query} onChange={e=>search(e.target.value)} placeholder="이름 또는 ID 검색" aria-label="노드 검색"/></label>
 <nav aria-label="노드 목록">{filtered.slice(0,nodeLimit).map(n=><button className={n.id===id?'active':''} key={n.id} onClick={()=>go(n.id)}><i style={{background:types.get(n.type)}}/>{n.label}<ChevronRight size={14}/></button>)}{!filtered.length&&<p>검색 결과 없음</p>}{filtered.length>nodeLimit&&<button onClick={()=>moreNodes(n=>n+80)}>다음 노드 80개</button>}</nav>
 </aside>
 <section className="center"><div className="viewHead"><div><div className="overline"><Waypoints size={14}/> EXPLORER</div><h1>Network explorer</h1></div><div className="tabs"><button title="그래프 보기" aria-pressed={tab==='map'} onClick={()=>selectTab('map')}><Network size={16}/>그래프</button><button title="근거 행 보기" aria-pressed={tab==='table'} onClick={()=>selectTab('table')}><Table2 size={16}/>관계 표</button>{entry?.key==='supply'&&<button aria-pressed={tab==='compare'} onClick={()=>selectTab('compare')}><GitCompare size={15}/>두 기업 비교</button>}{entry?.key==='model'&&<button aria-pressed={tab==='model'} onClick={()=>selectTab('model')}><Layers size={15}/>모델 비교</button>}</div></div>
 <div className="trail"><button className="icon" disabled={path.length<2} onClick={()=>back()} title="이전 노드" aria-label="이전 노드"><ArrowLeft size={16}/></button>
 {path.slice(-3).map((k,i,arr)=><React.Fragment key={i}>{i>0&&<ChevronRight size={12}/>}<button onClick={()=>back(path.length-arr.length+i)}>{idx.nodes.get(k).label}</button></React.Fragment>)}{entry&&<button className="shareSample" onClick={shareSample} title="이 예제와 노드의 링크 복사" aria-label="예제 링크 복사"><Link2 size={14}/></button>}{linkStatus&&<span className="linkStatus" role="status">{linkStatus}</span>}</div>
 {tab==='map'&&<div className="layoutbar">
 <label><span>범위</span> <select aria-label="탐색 범위" value={scope} onChange={e=>setScope(e.target.value)}><option value="all" disabled={!canShowAll(g)}>전체{!canShowAll(g)?' (크기 제한)':''}</option><option value="ego">선택 노드 주변</option></select></label>
 <label><span>배치</span> <select aria-label="레이아웃" value={mode} onChange={e=>setMode(e.target.value)}><option value="force">Force · 힘 기반</option><option value="circle">Circle · 원형</option>{types.size>=2&&types.size<=8&&<option value="columns">유형별 열</option>}</select></label>
 <button aria-label="배치 정지" title={frozen?'자동 배치 재개':'현재 배치 정지'} aria-pressed={frozen} disabled={mode!=='force'} onClick={()=>freeze(v=>!v)}>{frozen?<Play size={15}/>:<Pause size={15}/>}</button>
 <button aria-label="선택 노드 핀 전환" title="선택 노드 고정 / 해제 (드래그해도 고정)" onClick={()=>togglePin(v=>v+1)}><Pin size={15}/></button>
 <button aria-label="모든 핀 해제" title="모든 노드 고정 해제" disabled={!pins} onClick={()=>clearPins(v=>v+1)}><PinOff size={15}/><span>{pins}</span></button>
 <button title="노드 이름" aria-label="노드 이름 표시" aria-pressed={labels} onClick={()=>setLabels(v=>!v)}><Tags size={15}/></button>
 </div>}
 <div className="plot" hidden={tab!=='map'}><ForceGraphCanvas key={camera.rev} initialLayout={camera.snapshot} layoutRef={layoutRef} data={graph} selectedNodeId={id} onNodeClick={n=>go(n.id)} directed={g.directed} showLabels={labels} mode={mode} frozen={frozen} fitTrigger={fit} pinTrigger={pin} unpinTrigger={unpin} onPinsChange={countPins} linkDistance={70} chargeStrength={-120}/>
 <button className="fit icon" title="화면 맞춤" aria-label="화면 맞춤" onClick={()=>setFit(v=>v+1)}><LocateFixed size={18}/></button></div>
 {tab==='table'&&<div className="tablewrap"><table><thead><tr><th>CSV 행¹</th><th>Source</th><th>관계</th><th>Target</th>{weighted&&<th>가중치</th>}</tr></thead><tbody>{visibleRows.slice(0,rowLimit).map((e,i)=><tr key={i}><td>#{e.row}</td><td><button onClick={()=>go(e.source)}>{idx.nodes.get(e.source).label}</button></td><td>{e.relation}</td><td><button onClick={()=>go(e.target)}>{idx.nodes.get(e.target).label}</button></td>{weighted&&<td>{e.weight??"—"}</td>}</tr>)}</tbody></table>{!visibleRows.length&&<p>연결된 엣지가 없습니다.</p>}{visibleRows.length>rowLimit&&<button onClick={()=>moreRows(v=>v+40)}>다음 40개</button>}<small>¹ 헤더를 포함한 CSV 레코드 번호</small></div>}
 {tab==='compare'&&entry?.key==='supply'&&<Compare g={g} onSelect={k=>{go(k);selectTab('map')}}/>}
 {tab==='model'&&entry?.key==='model'&&<ModelDemo g={g} onSelect={k=>{go(k);selectTab('map')}}/>}
 <div className="legend">{[...types].slice(0,8).map(([t,c])=><span key={t}><i style={{background:c}}/>{t}</span>)}<span className="muted">{graph.nodes.length} nodes · {graph.links.length} edges 표시</span></div>
 </section>
 <aside className="inspector"><div className="overline"><Focus size={14}/> NODE INSPECTOR</div><h2 data-testid="focus">{node.label}</h2><span className="type"><i style={{background:types.get(node.type)}}/>{node.type}</span>
 <div className="subhead"><Layers size={15}/>직접 연결 <b>{peers.length}</b></div>
 {relations.length>1&&<label className="relationPicker">표시 관계 <select value={relation} aria-label="표시 관계" onChange={e=>{filterRelation(e.target.value);setExpanded([]);moreRows(40);morePeers(40)}}><option value="">전체</option>{relations.map(r=><option key={r}>{r}</option>)}</select></label>}
 <div className="peers">{peers.slice(0,peerLimit).map(k=><div className="peerRow" key={k}><button onClick={()=>go(k)}><span>{idx.nodes.get(k).label}</span><ArrowUpRight size={14}/></button><button className="branch" title={expanded.includes(k)?'이웃 접기':'중심을 유지하고 이웃 펼치기'} aria-label={'이웃 펼치기: '+idx.nodes.get(k).label} aria-pressed={expanded.includes(k)} disabled={!expanded.includes(k)&&expanded.length>=20} onClick={()=>branch(k)}>{expanded.includes(k)?<Minus size={14}/>:<GitBranch size={14}/>}</button></div>)}{peers.length>peerLimit&&<button onClick={()=>morePeers(n=>n+40)}>이웃 더 보기</button>}{!peers.length&&<p className="muted">해당 연결 없음</p>}</div>
 <details><summary><SlidersHorizontal size={14}/> 원본 속성</summary><dl>{Object.entries(node.attrs||{}).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{fmt(v)}</dd></React.Fragment>)}</dl></details>
 <section className="ask"><div className="overline"><Sparkles size={15}/> GRAPH INQUIRY</div><div className="inquiryHead"><h3>이 노드에 질문</h3><label><input type="checkbox" checked={aiAllowed} disabled={busy} onChange={e=>setAllowed(e.target.checked)}/> AI 허용</label></div><div className="examples">{['직접 연결된 노드는?','관계 유형별 건수는?'].map(q=><button key={q} onClick={()=>setQuestion(q)}>{q}</button>)}</div>
 <form onSubmit={e=>{e.preventDefault();ask(question)}}><textarea maxLength={400} placeholder="현재 노드에 대해 물어보세요" aria-label="AI 질문" value={question} onChange={e=>setQuestion(e.target.value)}/><button className="send" title="질문 보내기" aria-label="질문 보내기" disabled={!aiAllowed||busy||!question.trim()}><ArrowUp size={17}/></button></form>
 <small>{aiAllowed?(relation?'표시 필터와 무관하게 전체 연결에서 계산합니다. ':'')+'질문만 AI에 전송합니다.':'외부 AI 전송 꺼짐'}</small><div role="status">{busy&&'질문 해석 중…'}{warning&&<p>{warning}</p>}{answer&&<article><small>{answer.q}</small><h4>{answer.title}</h4><p>{answer.body}</p>{answer.plan&&<button type="button" onClick={recompute}>AI 없이 다시 계산</button>}{answer.refs.length>0&&<details><summary>근거 · {answer.refs.join(' · ')}</summary>{answer.rowIds ? <ul>{g.edges.filter(e=>answer.rowIds.includes(e.row)).map(e=><li key={e.row}>#{e.row} {idx.nodes.get(e.source).label} {(e.directed??g.directed)?'→':'↔'} {idx.nodes.get(e.target).label} ({e.relation||'유형 미지정'})</li>)}</ul> : <p>{node.id} · {node.label}</p>}</details>}</article>}</div></section>
 </aside></main>
 </>
}
function App(){
 const [seed]=useState(()=>sampleView(window.location.hash,catalog))
 const [key,select]=useState(seed?.key??'lesmis'),[local,setLocal]=useState(null),[open,show]=useState(false),[revision,bump]=useState(0),[restore,setRestore]=useState(seed?.view??{})
 const entry=catalog.find(c=>c.key===key),g=entry?.graph??local
 function switchTo(k){setRestore({});select(k);if(window.location.hash)window.history.replaceState(null,'',window.location.pathname)}
 function restoreProject({graph,view}){
   const builtIn=view?.path?canonicalSourceKey(graph):null
   if(!builtIn)setLocal(graph)
   switchTo(builtIn??'local');setRestore(view??{});bump(v=>v+1);show(false)
 }
 return <><Workspace key={key+':'+revision} g={g} local={local} entry={entry} choose={switchTo} restored={restore} onRestore={restoreProject} open={()=>show(true)}/>{open&&<Import onClose={()=>show(false)} onLoad={graph=>restoreProject({graph})}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>)
