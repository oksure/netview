import React,{useEffect,useMemo,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Upload,Search,ArrowLeft,LocateFixed,Table2,Sparkles,ArrowUp,ChevronRight,ChevronDown,Pause,Play,Pin,PinOff,Tags,Database,GitBranch,Minus,Link2,Check,GitCompare,Layers,Network,ExternalLink,FileText,ShieldCheck,Sun,Moon,Monitor,Command,CornerUpLeft,Loader2,RotateCcw,Info} from 'lucide-react'
import ForceGraphCanvas from './ForceGraphCanvas'
import Import from './Import'
import SessionMenu from './SessionMenu'
import CommandPalette from './CommandPalette'
import {canonicalSourceKey} from './session'
import Compare from './Compare'
import ModelDemo from './ModelDemo'
import CloudMenu from '../cloud/CloudMenu'
import {sampleView,sampleLink} from './share'
import {catalog} from './datasets'
import {canShowAll,projectGraph,weightScale} from './viewGraph'
import {indexGraph,inquire,other} from './inquiry'
import {useTheme,themeLabels} from './theme'
import './tokens.css'
import './style.css'

const fmt=v=>String(v??'')
const num=v=>Number(v).toLocaleString('ko-KR')
const codeKeys={Slash:'/',KeyF:'f',KeyL:'l',KeyP:'p',BracketLeft:'['}
const isMac=typeof navigator!=='undefined'&&/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent)
const themeIcons={system:Monitor,light:Sun,dark:Moon}

function Mark(){
  return <svg className="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M9 22 16 9l7 13Z" fill="none" stroke="currentColor" strokeWidth="2"/><rect x="5.5" y="18.5" width="7" height="7"/><rect className="markAccent" x="12.5" y="5.5" width="7" height="7"/><rect x="19.5" y="18.5" width="7" height="7"/></svg>
}

function Workspace({g,open,entry,choose,local,restored={},onRestore,theme,blocked}){
 const initial=entry?.key==='lesmis'?(g.nodes.find(n=>n.label==='Valjean')?.id??g.nodes[0].id):g.nodes[0].id
 const [path,setPath]=useState(restored.path?.length?restored.path:[initial]),[query,search]=useState(''),[tab,selectTab]=useState('map'),[fit,setFit]=useState(0)
 const [scope,setScope]=useState(canShowAll(g)?(restored.scope??(entry?'all':'ego')):'ego'),[mode,setMode]=useState(restored.mode??'force'),[frozen,freeze]=useState(restored.frozen??false)
 const [unpin,clearPins]=useState(0),[pin,togglePin]=useState(0),[pins,countPins]=useState(0),[labels,setLabels]=useState(restored.labels??true)
 const [question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[answers,setAnswers]=useState(()=>new Map(restored.answers??[])),[warning,setWarning]=useState('')
 const [expanded,setExpanded]=useState(restored.expanded??[]),[relation,filterRelation]=useState(restored.relation??''),[peerLimit,morePeers]=useState(40),[nodeLimit,moreNodes]=useState(80)
 const [aiAllowed,setAllowed]=useState(restored.aiAllowed??true),[linkStatus,setLinkStatus]=useState('')
 const [camera,setCamera]=useState({rev:0,snapshot:restored.layout}),[palette,showPalette]=useState(false)
 const lock=useRef(false),layoutRef=useRef(null),history=useRef([]),active=useRef(null),searchRef=useRef(null),composer=useRef(null)
 const idx=useMemo(()=>indexGraph(g),[g]), id=path.at(-1), node=idx.nodes.get(id), rows=idx.adjacent.get(id)
 active.current=id
 const weighted=useMemo(()=>g.edges.some(e=>typeof e.weight==='number'),[g])
 const scale=useMemo(()=>weightScale(g),[g])
 const visibleRows=useMemo(()=>relation?rows.filter(e=>e.relation===relation):rows,[rows,relation])
 const tie=useMemo(()=>{const m=new Map();for(const e of visibleRows){const k=other(e,id);if(k===id)continue;m.set(k,(m.get(k)??0)+(typeof e.weight==='number'?e.weight:0))}return m},[visibleRows,id])
 // Weighted graphs list the strongest ties first; ties keep CSV order.
 const peers=useMemo(()=>{const ks=[...tie.keys()];return weighted?ks.sort((a,b)=>tie.get(b)-tie.get(a)):ks},[tie,weighted])
 const strength=useMemo(()=>rows.reduce((t,e)=>t+(typeof e.weight==='number'?e.weight:0),0),[rows])
 const allPeers=useMemo(()=>new Set(rows.map(e=>other(e,id)).filter(k=>k!==id)).size,[rows,id])
 const flow=useMemo(()=>{let inn=0,out=0;for(const e of rows){if(!(e.directed??g.directed))continue;if(e.target===id)inn++;if(e.source===id)out++}return {inn,out}},[rows,id,g])
 const relations=useMemo(()=>[...new Set(g.edges.map(e=>e.relation).filter(Boolean))].sort(),[g])
 // Type order is fixed per dataset; the colour for each slot follows the active theme.
 const typeOrder=useMemo(()=>new Map([...new Set(g.nodes.map(n=>n.type))].map((t,i)=>[t,i])),[g])
 const types=useMemo(()=>new Map([...typeOrder].map(([t,i])=>[t,theme.palette.categories[i%theme.palette.categories.length]])),[typeOrder,theme.palette])
 const canvasPalette=useMemo(()=>({...theme.palette,typeColor:t=>types.get(t)}),[theme.palette,types])
 const directions=useMemo(()=>new Set(g.edges.map(e=>e.directed??g.directed)),[g])
 const directed=directions.size>1||(directions.values().next().value??g.directed)
 const directionLabel=directions.size>1?'혼합 방향':(directed?'방향 그래프':'무방향 그래프')
 const graphFocus=scope==='all'?null:id
 const graph=useMemo(()=>projectGraph(g,idx,typeOrder,graphFocus,expanded,relation),[g,idx,typeOrder,graphFocus,expanded,relation])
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
 useEffect(()=>{if(linkStatus!=='복사됨')return;const t=setTimeout(()=>setLinkStatus(''),2200);return ()=>clearTimeout(t)},[linkStatus])
 async function ask(q){
   if(!aiAllowed||lock.current||!q.trim())return;lock.current=true;setBusy(true);setWarning('')
   try {
     const r=await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q.trim()}),signal:AbortSignal.timeout(35000)})
     if(!r.ok)throw Error(r.status===429?'오늘 쓸 수 있는 AI 질문을 모두 썼습니다. 그래프 탐색은 계속할 수 있습니다.':'AI에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
     const {op,yearFilter}=await r.json();const result=inquire(idx,id,op,yearFilter)
     setAnswers(prev=>new Map(prev).set(id,{...result,q,plan:yearFilter?{op,yearFilter}:{op}}));if(active.current===id)setQuestion('')
   } catch(e){if(active.current===id)setWarning(e.message)}finally{lock.current=false;setBusy(false)}
 }
 const answer=answers.get(id)
 function recompute(){if(!answer?.plan)return;const {op,yearFilter}=answer.plan
   const result=inquire(idx,id,op,yearFilter);setAnswers(prev=>new Map(prev).set(id,{...answer,...result}));setWarning('같은 데이터와 조건으로 다시 계산했습니다.')}

 // A file dropped anywhere outside a drop zone must not make the browser leave the in-memory workspace.
 useEffect(()=>{
   const stop=e=>{if(e.dataTransfer?.types?.includes('Files'))e.preventDefault()}
   window.addEventListener('dragover',stop);window.addEventListener('drop',stop)
   return ()=>{window.removeEventListener('dragover',stop);window.removeEventListener('drop',stop)}
 },[])
 // Single-key shortcuts never fire while typing or while a dialog owns the keyboard.
 const keys=useRef({})
 keys.current={back,go,fit:()=>{selectTab('map');setFit(v=>v+1)},labels:()=>setLabels(v=>!v),pin:()=>togglePin(v=>v+1)}
 useEffect(()=>{
   function onKey(e){
     if(e.defaultPrevented||blocked)return
     if((e.metaKey||e.ctrlKey)&&!e.altKey&&(e.code==='KeyK'||e.key.toLowerCase()==='k')){e.preventDefault();showPalette(v=>!v);return}
     if(palette||e.metaKey||e.ctrlKey||e.altKey||e.target.closest?.('input,textarea,select,[contenteditable="true"],dialog'))return
     // The typed character decides (so Dvorak and Colemak work); the physical key is used only when
     // the key is not printable ASCII, e.g. 'Process' or a jamo while a Hangul IME is active.
     const k=/^[\x20-\x7e]$/.test(e.key)?e.key.toLowerCase():codeKeys[e.code]
     if(k==='/'){e.preventDefault();searchRef.current?.focus()}
     else if(k==='f')keys.current.fit()
     else if(k==='l')keys.current.labels()
     else if(k==='p')keys.current.pin()
     else if(k==='[')keys.current.back()
   }
   window.addEventListener('keydown',onKey);return ()=>window.removeEventListener('keydown',onKey)
 },[palette,blocked])

 const ThemeIcon=themeIcons[theme.preference]
 const paletteItems=useMemo(()=>[
   {id:'csv',group:'작업',label:'CSV 열기',icon:Upload,run:open,words:'파일 가져오기 import'},
   {id:'fit',group:'작업',label:'화면 맞춤',icon:LocateFixed,keys:'F',run:()=>keys.current.fit(),words:'fit zoom'},
   {id:'labels',group:'작업',label:labels?'노드 이름 숨기기':'노드 이름 보이기',icon:Tags,keys:'L',run:()=>keys.current.labels()},
   {id:'pin',group:'작업',label:'선택 노드 고정 전환',icon:Pin,keys:'P',run:()=>keys.current.pin()},
   {id:'back',group:'작업',label:'이전 노드로',icon:CornerUpLeft,keys:'[',run:()=>keys.current.back(),words:'뒤로 back'},
   {id:'map',group:'보기',label:'그래프 보기',icon:Network,run:()=>selectTab('map')},
   {id:'table',group:'보기',label:'관계 표 보기',icon:Table2,run:()=>selectTab('table')},
   ...(entry?.key==='supply'?[{id:'compare',group:'보기',label:'두 기업 비교',icon:GitCompare,run:()=>selectTab('compare')}]:[]),
   ...(entry?.key==='model'?[{id:'model',group:'보기',label:'모델 비교',icon:Layers,run:()=>selectTab('model')}]:[]),
   {id:'theme',group:'보기',label:`테마 바꾸기 (현재 ${themeLabels[theme.preference]})`,icon:ThemeIcon,run:theme.cycle,words:'다크 라이트 dark light'},
   ...catalog.map(c=>({id:'ds-'+c.key,group:'데이터셋',label:c.graph.name,icon:Database,meta:`노드 ${num(c.graph.nodes.length)}`,run:()=>choose(c.key)})),
   ...(local?[{id:'ds-local',group:'데이터셋',label:`${local.name} (내 CSV)`,icon:Database,meta:`노드 ${num(local.nodes.length)}`,run:()=>choose('local')}]:[]),
 ],[open,labels,entry,theme,ThemeIcon,local,choose])
 const paletteNodes=useMemo(()=>g.nodes.map(n=>({id:'n-'+n.id,group:'노드',label:n.label,meta:n.type,color:types.get(n.type),words:n.id,run:()=>{selectTab('map');keys.current.go(n.id)}})),[g,types])
 const crumbs=path.slice(-3),hidden=path.length-crumbs.length
 const kbd=isMac?'⌘K':'Ctrl K'

 return <div className="app">
 <header className="topbar">
  <a className="brand" href="./" aria-label="NetView 처음으로"><Mark/><span className="brandName">NetView</span><span className="badge">베타</span></a>
  <span className="topDivider" aria-hidden="true"/>
  <label className="datasetPicker"><Database size={15} aria-hidden="true"/><select aria-label="데이터셋 선택" value={entry?.key??'local'} onChange={e=>choose(e.target.value)}>{catalog.map(c=><option key={c.key} value={c.key}>{c.graph.name}</option>)}{local&&<option value="local">{local.name} (내 CSV)</option>}</select><ChevronDown size={14} aria-hidden="true"/></label>
  <div className="topActions">
   <button type="button" className="searchTrigger" onClick={()=>showPalette(true)} aria-label="명령과 노드 검색" aria-keyshortcuts={isMac?'Meta+K':'Control+K'}><Search size={15} aria-hidden="true"/><span className="searchHint">검색과 명령</span><kbd>{kbd}</kbd></button>
   {import.meta.env.VITE_PRIVATE_PROJECTS==='true'&&<CloudMenu getSnapshot={()=>({graph:g,view:getView()})} onRestore={onRestore}/>}
   <SessionMenu graph={g} getView={getView} onRestore={onRestore}/>
   <button type="button" className="iconButton" onClick={theme.cycle} aria-label={`테마: ${themeLabels[theme.preference]}`} data-tip={`테마: ${themeLabels[theme.preference]}`}><ThemeIcon size={16} aria-hidden="true"/></button>
   <button type="button" className="button primary" onClick={open} aria-label="CSV 열기"><Upload size={15} aria-hidden="true"/><span className="buttonLabel">CSV 열기</span></button>
  </div>
 </header>
 <main className="workspace">
 <aside className="library" aria-label="데이터셋과 노드 목록">
  <section className="datasetCard">
   <h2 className="datasetName">{g.name}</h2>
   <div className="tags"><span className="tag">{entry?'예제 데이터':'내 CSV'}</span><span className="tag">{directionLabel}</span></div>
   <dl className="stats">
    <div><dt>노드</dt><dd>{num(g.nodes.length)}</dd></div>
    <div><dt>엣지</dt><dd>{num(g.edges.length)}</dd></div>
    <div><dt>유형</dt><dd>{num(typeOrder.size)}</dd></div>
    <div><dt>관계</dt><dd>{num(relations.length)}</dd></div>
   </dl>
   <ul className="docLinks">
    {entry?.url&&<li><a href={entry.url} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden="true"/>원자료 출처</a></li>}
    {entry&&entry.key!=='orbit'&&<li><a href="/dataset-notices.txt" target="_blank" rel="noreferrer"><FileText size={13} aria-hidden="true"/>데이터 설명과 이용 조건</a></li>}
    <li><a href="/about.html" target="_blank" rel="noreferrer"><ShieldCheck size={13} aria-hidden="true"/>데이터 처리 안내</a></li>
   </ul>
   <p className="supportNote">누구나 무료로 쓰는 공개 도구입니다. 한국연구재단 우수신진연구(NRF-2022R1C1C1011888) 지원으로 개발했습니다. <a href="/about.html#free" target="_blank" rel="noreferrer">이용 원칙</a></p>
  </section>
  <section className="nodeIndex">
   <div className="sectionHead"><h3>노드</h3><span className="count">{num(filtered.length)}</span></div>
   <label className="searchField"><Search size={15} aria-hidden="true"/><input ref={searchRef} value={query} onChange={e=>search(e.target.value)} placeholder="이름 또는 ID 검색" aria-label="노드 검색" aria-keyshortcuts="/"/><kbd aria-hidden="true">/</kbd></label>
   <nav className="nodeList" aria-label="노드 목록">{filtered.slice(0,nodeLimit).map(n=><button type="button" className={n.id===id?'active':''} aria-current={n.id===id?'true':undefined} key={n.id} onClick={()=>go(n.id)}><i className="swatch" style={{background:types.get(n.type)}} aria-hidden="true"/><span className="nodeLabel">{n.label}</span><span className="degree">{idx.adjacent.get(n.id).length}</span></button>)}
    {!filtered.length&&<p className="empty">‘{query}’와 일치하는 노드가 없습니다.</p>}
    {filtered.length>nodeLimit&&<button type="button" className="more" onClick={()=>moreNodes(n=>n+80)}>노드 80개 더 보기</button>}</nav>
  </section>
 </aside>
 <section className="center" aria-label="탐색 화면">
  <div className="centerBar">
   <nav className="trail" aria-label="탐색 경로">
    <button type="button" className="iconButton" disabled={path.length<2} onClick={()=>back()} aria-label="이전 노드" data-tip="이전 노드 ([)"><ArrowLeft size={16} aria-hidden="true"/></button>
    <ol>{hidden>0&&<li className="crumbMore" aria-label={`앞선 노드 ${hidden}개`}>…</li>}{crumbs.map((k,i)=>{const last=i===crumbs.length-1;return <li key={path.length-crumbs.length+i}>{(i>0||hidden>0)&&<ChevronRight size={13} aria-hidden="true"/>}<button type="button" aria-current={last?'page':undefined} onClick={()=>back(path.length-crumbs.length+i)}>{idx.nodes.get(k).label}</button></li>})}</ol>
   </nav>
   <div className="tabs" role="group" aria-label="보기 전환">
    <button type="button" aria-pressed={tab==='map'} onClick={()=>selectTab('map')}><Network size={15} aria-hidden="true"/>그래프</button>
    <button type="button" aria-pressed={tab==='table'} onClick={()=>selectTab('table')}><Table2 size={15} aria-hidden="true"/>관계 표</button>
    {entry?.key==='supply'&&<button type="button" aria-pressed={tab==='compare'} onClick={()=>selectTab('compare')}><GitCompare size={15} aria-hidden="true"/>두 기업 비교</button>}
    {entry?.key==='model'&&<button type="button" aria-pressed={tab==='model'} onClick={()=>selectTab('model')}><Layers size={15} aria-hidden="true"/>모델 비교</button>}
   </div>
  </div>
  <div className="plot" hidden={tab!=='map'}>
   <div className="toolbar" role="toolbar" aria-label="그래프 도구">
    <label className="toolSelect"><span>범위</span><select aria-label="탐색 범위" value={scope} onChange={e=>setScope(e.target.value)}><option value="all" disabled={!canShowAll(g)}>전체{!canShowAll(g)?' (크기 제한)':''}</option><option value="ego">선택 노드 주변</option></select><ChevronDown size={13} aria-hidden="true"/></label>
    <label className="toolSelect"><span>배치</span><select aria-label="레이아웃" value={mode} onChange={e=>setMode(e.target.value)}><option value="force">힘 기반</option><option value="circle">원형</option>{typeOrder.size>=2&&typeOrder.size<=8&&<option value="columns">유형별 열</option>}</select><ChevronDown size={13} aria-hidden="true"/></label>
    <span className="toolDivider" aria-hidden="true"/>
    <button type="button" aria-label="배치 정지" data-tip={frozen?'자동 배치 재개':'자동 배치 정지'} aria-pressed={frozen} disabled={mode!=='force'} onClick={()=>freeze(v=>!v)}>{frozen?<Play size={15} aria-hidden="true"/>:<Pause size={15} aria-hidden="true"/>}</button>
    <button type="button" aria-label="선택 노드 핀 전환" data-tip="선택 노드 고정 (P)" onClick={()=>togglePin(v=>v+1)}><Pin size={15} aria-hidden="true"/></button>
    <button type="button" aria-label="모든 핀 해제" data-tip="고정 모두 해제" disabled={!pins} onClick={()=>clearPins(v=>v+1)}><PinOff size={15} aria-hidden="true"/><span className="pinCount">{pins}</span></button>
    <button type="button" aria-label="노드 이름 표시" data-tip="노드 이름 (L)" aria-pressed={labels} onClick={()=>setLabels(v=>!v)}><Tags size={15} aria-hidden="true"/></button>
   </div>
   {entry&&<div className="shareBox"><button type="button" className="shareSample" onClick={shareSample} aria-label="예제 링크 복사">{linkStatus==='복사됨'?<Check size={14} aria-hidden="true"/>:<Link2 size={14} aria-hidden="true"/>}<span>{linkStatus==='복사됨'?'복사됨':'링크 복사'}</span></button>{linkStatus&&linkStatus!=='복사됨'&&<span className="linkStatus" role="status">{linkStatus}</span>}{linkStatus==='복사됨'&&<span className="srOnly" role="status">링크를 복사했습니다</span>}</div>}
   <ForceGraphCanvas key={camera.rev} initialLayout={camera.snapshot} layoutRef={layoutRef} data={graph} selectedNodeId={id} onNodeClick={n=>go(n.id)} directed={g.directed} showLabels={labels} mode={mode} frozen={frozen} fitTrigger={fit} pinTrigger={pin} unpinTrigger={unpin} onPinsChange={countPins} linkDistance={70} chargeStrength={-120} palette={canvasPalette}/>
   <div className="legend" aria-label="범례">
    <ul>{[...types].slice(0,8).map(([t,c])=><li key={t}><i className="swatch" style={{background:c}} aria-hidden="true"/>{t}</li>)}{types.size>8&&<li className="muted">외 {types.size-8}개 유형</li>}</ul>
    {entry?.typeNote&&<p className="typeNote">{entry.typeNote}</p>}
    {scale&&<p className="weightKey" aria-label={`선 굵기는 가중치를 나타냅니다. 범위 ${num(scale.lo)}에서 ${num(scale.hi)}`}><span>선 굵기 = 가중치</span><i style={{height:scale.width(scale.lo)}} aria-hidden="true"/><span className="mono">{num(scale.lo)}</span><i style={{height:scale.width((scale.lo+scale.hi)/2)}} aria-hidden="true"/><i style={{height:scale.width(scale.hi)}} aria-hidden="true"/><span className="mono">{num(scale.hi)}</span></p>}
    <p className="visibleCount">{num(graph.nodes.length)}개 노드, {num(graph.links.length)}개 엣지 표시</p>
   </div>
   <button type="button" className="fit iconButton" aria-label="화면 맞춤" data-tip="화면 맞춤 (F)" onClick={()=>setFit(v=>v+1)}><LocateFixed size={17} aria-hidden="true"/></button>
  </div>
  {tab==='table'&&<div className="tablewrap"><table className="dataTable"><thead><tr><th scope="col">CSV 행<sup>1</sup></th><th scope="col">출발</th><th scope="col">관계</th><th scope="col">도착</th>{weighted&&<th scope="col" className="numeric">가중치</th>}</tr></thead><tbody>{visibleRows.slice(0,rowLimit).map((e,i)=><tr key={i}><td className="mono">#{e.row}</td><td><button type="button" className="link" onClick={()=>go(e.source)}>{idx.nodes.get(e.source).label}</button></td><td>{e.relation||<span className="muted">미지정</span>}</td><td><button type="button" className="link" onClick={()=>go(e.target)}>{idx.nodes.get(e.target).label}</button></td>{weighted&&<td className="numeric mono">{e.weight??'–'}</td>}</tr>)}</tbody></table>{!visibleRows.length&&<p className="empty">연결된 엣지가 없습니다.</p>}{visibleRows.length>rowLimit&&<button type="button" className="button more" onClick={()=>moreRows(v=>v+40)}>40행 더 보기</button>}<p className="footnote"><sup>1</sup> 헤더를 포함한 CSV 레코드 번호입니다.</p></div>}
  {tab==='compare'&&entry?.key==='supply'&&<Compare g={g} onSelect={k=>{go(k);selectTab('map')}}/>}
  {tab==='model'&&entry?.key==='model'&&<ModelDemo g={g} onSelect={k=>{go(k);selectTab('map')}}/>}
 </section>
 <aside className="inspector" aria-label="선택한 노드">
  <section className="nodeHeader">
   <span className="typeTag"><i className="swatch" style={{background:types.get(node.type)}} aria-hidden="true"/>{node.type}</span>
   <h2 data-testid="focus">{node.label}</h2>
   {node.id!==node.label&&<p className="nodeId">ID <code>{node.id}</code></p>}
   <dl className="nodeStats">
    <div><dt>이웃</dt><dd>{num(allPeers)}</dd></div>
    <div><dt>엣지</dt><dd>{num(rows.length)}</dd></div>
    {weighted&&<div><dt>가중치 합</dt><dd>{num(strength)}</dd></div>}
    {idx.hasDirection&&<><div><dt>들어옴</dt><dd>{num(flow.inn)}</dd></div><div><dt>나감</dt><dd>{num(flow.out)}</dd></div></>}
   </dl>
  </section>
  <section className="panel">
   <div className="sectionHead"><h3>직접 연결</h3><span className="count">{num(peers.length)}</span></div>
   {relations.length>1&&<label className="relationPicker"><span>관계</span><select value={relation} aria-label="표시 관계" onChange={e=>{filterRelation(e.target.value);setExpanded([]);moreRows(40);morePeers(40)}}><option value="">전체</option>{relations.map(r=><option key={r}>{r}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></label>}
   <div className="peers">{peers.slice(0,peerLimit).map(k=>{const p=idx.nodes.get(k),on=expanded.includes(k);return <div className="peerRow" key={k}><button type="button" className="peerName" onClick={()=>go(k)}><i className="swatch" style={{background:types.get(p.type)}} aria-hidden="true"/><span>{p.label}</span>{weighted&&<em className="tieWeight" title="이 노드와 잇는 엣지의 가중치 합">{num(tie.get(k))}</em>}<ChevronRight size={14} aria-hidden="true"/></button><button type="button" className="branch" title={on?'이웃 접기':'중심을 유지하고 이웃 펼치기'} aria-label={'이웃 펼치기: '+p.label} aria-pressed={on} disabled={!on&&expanded.length>=20} onClick={()=>branch(k)}>{on?<Minus size={14} aria-hidden="true"/>:<GitBranch size={14} aria-hidden="true"/>}</button></div>})}
    {peers.length>peerLimit&&<button type="button" className="more" onClick={()=>morePeers(n=>n+40)}>이웃 40개 더 보기</button>}
    {!peers.length&&<p className="empty">{relation?'이 관계로 연결된 노드가 없습니다.':'연결된 노드가 없습니다.'}</p>}</div>
  </section>
  <details className="panel attributes"><summary><span>원본 속성</span><span className="count">{Object.keys(node.attrs||{}).length}</span><ChevronDown size={14} aria-hidden="true"/></summary>{Object.keys(node.attrs||{}).length?<dl>{Object.entries(node.attrs||{}).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{fmt(v)}</dd></React.Fragment>)}</dl>:<p className="empty">속성이 없습니다.</p>}</details>
  <section className="panel ask" aria-labelledby="ask-title">
   <div className="askHead"><h3 id="ask-title"><Sparkles size={15} aria-hidden="true"/>이 노드에 질문</h3><label className="switch"><input type="checkbox" checked={aiAllowed} disabled={busy} onChange={e=>setAllowed(e.target.checked)}/><span className="switchTrack" aria-hidden="true"/>AI 허용</label></div>
   <div className="examples">{['직접 연결된 노드는?','관계 유형별 건수는?'].map(q=><button type="button" key={q} onClick={()=>{setQuestion(q);composer.current?.focus()}}>{q}</button>)}</div>
   <form className="composer" onSubmit={e=>{e.preventDefault();ask(question)}}><textarea ref={composer} maxLength={400} placeholder={aiAllowed?`${node.label}에 대해 물어보세요`:'AI 전송이 꺼져 있습니다'} aria-label="AI 질문" value={question} disabled={!aiAllowed} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();ask(question)}}}/><div className="composerBar"><span className="charCount">{question.length}/400</span><button className="send" aria-label="질문 보내기" disabled={!aiAllowed||busy||!question.trim()}>{busy?<Loader2 className="spin" size={16} aria-hidden="true"/>:<ArrowUp size={16} aria-hidden="true"/>}</button></div></form>
   <p className="hint"><Info size={13} aria-hidden="true"/>{aiAllowed?(relation?'표시 필터와 상관없이 전체 연결에서 계산합니다. ':'')+'질문 문장만 AI로 보내고, 답과 근거는 이 기기에서 계산합니다.':'외부 AI 전송이 꺼져 있습니다.'}</p>
   <div role="status" aria-live="polite">{busy&&<div className="answerSkeleton" aria-label="질문 해석 중"><span/><span/><span/></div>}{warning&&<p className="notice">{warning}</p>}{answer&&!busy&&<article className="answer"><p className="answerQ">{answer.q}</p><h4>{answer.title}</h4><p className="answerBody">{answer.body}</p>{answer.plan&&<button type="button" className="textButton" onClick={recompute}><RotateCcw size={13} aria-hidden="true"/>AI 없이 다시 계산</button>}{answer.refs.length>0&&<details className="evidence"><summary>근거 {answer.refs.length}건 보기</summary>{answer.rowIds ? <ul>{g.edges.filter(e=>answer.rowIds.includes(e.row)).map(e=><li key={e.row}><span className="mono">#{e.row}</span> {idx.nodes.get(e.source).label} {(e.directed??g.directed)?'→':'↔'} {idx.nodes.get(e.target).label} <span className="muted">{e.relation||'유형 미지정'}</span></li>)}</ul> : <p><span className="mono">{node.id}</span> {node.label}</p>}<p className="refs">{answer.refs.join(', ')}</p></details>}</article>}</div>
  </section>
 </aside>
 </main>
 {palette&&<CommandPalette items={paletteItems} nodes={paletteNodes} onClose={()=>showPalette(false)}/>}
 </div>
}
function App(){
 const theme=useTheme()
 const [seed]=useState(()=>sampleView(window.location.hash,catalog))
 const [key,select]=useState(seed?.key??'lesmis'),[local,setLocal]=useState(null),[open,show]=useState(false),[revision,bump]=useState(0),[restore,setRestore]=useState(seed?.view??{})
 const entry=catalog.find(c=>c.key===key),g=entry?.graph??local
 function switchTo(k){setRestore({});select(k);if(window.location.hash)window.history.replaceState(null,'',window.location.pathname)}
 function restoreProject({graph,view}){
   const builtIn=view?.path?canonicalSourceKey(graph):null
   if(!builtIn)setLocal(graph)
   switchTo(builtIn??'local');setRestore(view??{});bump(v=>v+1);show(false)
 }
 return <><Workspace key={key+':'+revision} g={g} local={local} entry={entry} choose={switchTo} restored={restore} onRestore={restoreProject} open={()=>show(true)} theme={theme} blocked={open}/>{open&&<Import onClose={()=>show(false)} onLoad={graph=>restoreProject({graph})}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>)
