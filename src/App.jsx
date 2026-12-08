import React,{useEffect,useMemo,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Upload,Search,ArrowLeft,LocateFixed,Table2,Sparkles,ArrowUp,ChevronRight,ChevronDown,Pause,Play,Pin,PinOff,Tags,Database,GitBranch,Minus,Link2,Check,GitCompare,Layers,Network,ExternalLink,FileText,ShieldCheck,Sun,Moon,Monitor,Command,CornerUpLeft,Loader2,RotateCcw,Info,House,BookOpen} from 'lucide-react'
import ForceGraphCanvas from './ForceGraphCanvas'
import Import from './Import'
import SessionMenu from './SessionMenu'
import CommandPalette from './CommandPalette'
import {canonicalSourceKey} from './session'
import Compare from './Compare'
import ModelDemo from './ModelDemo'
import CloudMenu, {GitHubMark, useCloudSession} from '../cloud/CloudMenu'
import {loadShare, sharePath} from '../cloud/client.js'
import {sampleView,sampleLink} from './share'
import {catalog} from './datasets'
import {canShowAll,projectGraph,weightScale} from './viewGraph'
import {indexGraph,inquire,other,BLANK_RELATION} from './inquiry'
import {useTheme,themeLabels} from './theme'
import './index.css'
import './app.css'
import {cn} from './lib/utils'
import {Button} from './components/ui/button'
import {Badge} from './components/ui/badge'
import {Card,CardHeader,CardDescription} from './components/ui/card'
import {Input} from './components/ui/input'
import {NativeSelect} from './components/ui/native-select'
import {Kbd} from './components/ui/kbd'
import {Separator} from './components/ui/separator'
import {Switch} from './components/ui/switch'
import {Segmented,SegmentedItem} from './components/ui/segmented'
import {Tooltip,TooltipProvider} from './components/ui/tooltip'

const fmt=v=>String(v??'')
const num=v=>Number(v).toLocaleString('ko-KR')
const codeKeys={Slash:'/',KeyF:'f',KeyL:'l',KeyP:'p',KeyH:'h',BracketLeft:'['}
const NONE=[]
// Keeps the array identity when nothing is expanded, so the projected graph (and the layout) stays put.
const collapse=xs=>xs.length?NONE:xs
const isMac=typeof navigator!=='undefined'&&/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent)
const themeIcons={system:Monitor,light:Sun,dark:Moon}
const docLink='flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] text-muted-foreground no-underline outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 [&_svg]:size-3.5'
const tableLink='text-left font-medium leading-snug text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/40'

function Mark(){
  return <svg className="mark size-6 flex-none text-foreground [&_circle]:fill-current [&_.markAccent]:fill-primary" viewBox="0 0 32 32" aria-hidden="true"><path d="M9 22 16 9l7 13Z" fill="none" stroke="currentColor" strokeWidth="2"/><circle cx="9" cy="22" r="4"/><circle className="markAccent" cx="16" cy="9" r="4"/><circle cx="23" cy="22" r="4"/></svg>
}

function Workspace({g,open,entry,choose,local,restored={},onRestore,theme,blocked,cloud,banner=null}){
 const initial=entry?.key==='lesmis'?(g.nodes.find(n=>n.label==='Valjean')?.id??g.nodes[0].id):g.nodes[0].id
 const [path,setPath]=useState(restored.path?.length?restored.path:[initial]),[query,search]=useState(''),[tab,selectTab]=useState('map'),[fit,setFit]=useState(0)
 const [scope,setScope]=useState(canShowAll(g)?(restored.scope??(entry?'all':'ego')):'ego'),[mode,setMode]=useState(restored.mode??'force'),[frozen,freeze]=useState(restored.frozen??false)
 const [unpin,clearPins]=useState(0),[pin,togglePin]=useState(0),[pins,countPins]=useState(0),[labels,setLabels]=useState(restored.labels??true)
 const [question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[answers,setAnswers]=useState(()=>new Map(restored.answers??[])),[warning,setWarning]=useState('')
 const [expanded,setExpanded]=useState(restored.expanded?.length?restored.expanded:NONE),[relation,filterRelation]=useState(restored.relation??''),[peerLimit,morePeers]=useState(40),[nodeLimit,moreNodes]=useState(80)
 const [aiAllowed,setAllowed]=useState(restored.aiAllowed??true),[linkStatus,setLinkStatus]=useState('')
 // AI questions are for signed-in accounts. With accounts on and nobody signed in, the composer
 // gives way to the sign-in buttons; the server enforces the same rule.
 const signedOut=cloud?.status?.enabled===true&&!cloud.status.account,providers=(cloud?.status?.providers??[]).filter(p=>p==='github'||p==='google')
 const [camera,setCamera]=useState({rev:0,snapshot:restored.layout}),[palette,showPalette]=useState(false)
 // The comparison outlives the tab, so a trip to the map to check evidence does not reset it.
 const [comparison,setComparison]=useState(null)
 const lock=useRef(false),layoutRef=useRef(null),history=useRef(restored.history?.map(h=>h&&{...h,expanded:h.expanded.length?h.expanded:NONE})??[]),active=useRef(null),searchRef=useRef(null),composer=useRef(null)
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
 const shownExpanded=graphFocus===null?NONE:expanded
 const graph=useMemo(()=>projectGraph(g,idx,typeOrder,graphFocus,shownExpanded,relation),[g,idx,typeOrder,graphFocus,shownExpanded,relation])
 const filtered=useMemo(()=>g.nodes.filter(n=>(n.label+' '+n.id).toLowerCase().includes(query.toLowerCase())),[g,query])
 const [rowLimit,moreRows]=useState(40)
 // Back history travels with the view, so Back after a restore does what it did before saving.
 function getView(){return {path,scope,mode,frozen,labels,expanded,relation,aiAllowed,answers:[...answers],layout:layoutRef.current?.()??null,
   history:Array.from({length:Math.min(history.current.length,path.length-1)},(_,i)=>history.current[i]??null)}}
 function go(to){
   if(to===id||!idx.nodes.has(to))return
   history.current[path.length-1]={scope,mode,frozen,labels,expanded,relation,camera:layoutRef.current?.()?.camera??null}
   if(path.length>=100){history.current.shift();setPath([...path.slice(1),to])}else setPath([...path,to])
   setExpanded(collapse);setQuestion('');setWarning('');moreRows(40);morePeers(40);setLinkStatus('')
 }
 function back(target=path.length-2){
   if(target<0||target>=path.length-1)return
   const prev=history.current[target]
   // Back restores the earlier view and, in the whole-graph view, its camera. Node positions and
   // pins stay as they are now: the user's later drags and pins are not undone.
   if(prev){const now=layoutRef.current?.(),camera=prev.scope==='all'&&scope==='all'?prev.camera??null:null
     setScope(prev.scope);setMode(prev.mode);freeze(prev.frozen);setLabels(prev.labels);setExpanded(prev.expanded.length?prev.expanded:NONE);filterRelation(prev.relation);setCamera(c=>({rev:c.rev+1,snapshot:now&&{...now,camera}}))}
   else setExpanded(collapse)
   history.current.length=target;setPath(path.slice(0,target+1));setQuestion('');setWarning('');moreRows(40);morePeers(40);setLinkStatus('')
 }
 const initialScope=canShowAll(g)?(entry?'all':'ego'):'ego'
 // The first screen of this dataset: its starting node and view, fitted to the canvas. Pins stay.
 function home(){
   history.current.length=0;setPath(p=>p.length===1&&p[0]===initial?p:[initial]);setScope(initialScope);setMode('force');freeze(false)
   setExpanded(collapse);filterRelation('');setQuestion('');setWarning('');moreRows(40);morePeers(40);setLinkStatus('');selectTab('map');setFit(v=>v+1)
 }
 function branch(k){setScope('ego');setExpanded(xs=>xs.includes(k)?xs.filter(x=>x!==k):[...xs,k].slice(0,20))}
 async function shareSample(){try{await navigator.clipboard.writeText(sampleLink(window.location,entry,id,scope));setLinkStatus('복사됨')}catch{setLinkStatus(sampleLink(window.location,entry,id,scope))}}
 useEffect(()=>{if(linkStatus!=='복사됨')return;const t=setTimeout(()=>setLinkStatus(''),2200);return ()=>clearTimeout(t)},[linkStatus])
 async function ask(q){
   if(signedOut||!aiAllowed||lock.current||!q.trim())return;lock.current=true;setBusy(true);setWarning('')
   try {
     const r=await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q.trim()}),signal:AbortSignal.timeout(35000)})
     if(r.status===401){void cloud?.refresh?.().catch(()=>{});throw Error('AI 질문은 로그인한 뒤 쓸 수 있습니다. 그래프 탐색과 표는 로그인 없이 쓸 수 있습니다.')}
     if(!r.ok)throw Error(r.status===429?'오늘 쓸 수 있는 AI 질문을 모두 썼습니다. 그래프 탐색은 계속할 수 있습니다.':'AI에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
     const {op,yearFilter}=await r.json();const result=inquire(idx,id,op,yearFilter,!!entry)
     setAnswers(prev=>new Map(prev).set(id,{...result,q,plan:yearFilter?{op,yearFilter}:{op}}));if(active.current===id)setQuestion(cur=>cur===q?'':cur)
   } catch(e){if(active.current===id)setWarning(e.message)}finally{lock.current=false;setBusy(false)}
 }
 const answer=answers.get(id)
 function recompute(){if(!answer?.plan)return;const {op,yearFilter}=answer.plan
   const result=inquire(idx,id,op,yearFilter,!!entry);setAnswers(prev=>new Map(prev).set(id,{...answer,...result}));setWarning('같은 데이터와 조건으로 다시 계산했습니다.')}

 // A file dropped anywhere outside a drop zone must not make the browser leave the in-memory workspace.
 useEffect(()=>{
   const stop=e=>{if(e.dataTransfer?.types?.includes('Files'))e.preventDefault()}
   window.addEventListener('dragover',stop);window.addEventListener('drop',stop)
   return ()=>{window.removeEventListener('dragover',stop);window.removeEventListener('drop',stop)}
 },[])
 // Single-key shortcuts never fire while typing or while a dialog owns the keyboard.
 const keys=useRef({})
 keys.current={back,go,home,fit:()=>{selectTab('map');setFit(v=>v+1)},labels:()=>setLabels(v=>!v),pin:()=>togglePin(v=>v+1)}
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
     else if(k==='h')keys.current.home()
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
   {id:'home',group:'작업',label:'처음 화면으로',icon:House,keys:'H',run:()=>keys.current.home(),words:'홈 초기 처음 home reset'},
   {id:'docs',group:'도움말',label:'사용 안내 열기',icon:BookOpen,run:()=>window.open('/docs/','_blank','noopener'),words:'문서 docs help 도움말 self-host'},
   {id:'source',group:'도움말',label:'GitHub 저장소 열기',icon:ExternalLink,run:()=>window.open('https://github.com/oksure/netview','_blank','noopener'),words:'소스 코드 source github'},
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

 const toolBtn='size-8 text-ink-2 aria-pressed:bg-brand-soft aria-pressed:text-primary'
 const statCell='min-w-0 px-3 py-2.5'
 return <TooltipProvider><div className="app flex h-dvh min-h-[560px] flex-col bg-sidebar">
 <header className="topbar relative z-20 flex h-14 flex-none items-center gap-3 bg-sidebar px-4">
  <a className="brand inline-flex flex-none items-center gap-2.5 text-foreground no-underline" href="/" aria-label="NetView 처음으로"><Mark/><span className="brandName text-[17px] font-bold tracking-tight">NetView</span><Badge variant="brand" className="badge h-5 px-1.5 text-[10.5px]">베타</Badge></a>
  <Separator orientation="vertical" className="topDivider h-6"/>
  <NativeSelect wrapperClassName="datasetPicker w-[280px] max-w-[300px]" className="pl-9" prefix={<Database aria-hidden="true"/>} aria-label="데이터셋 선택" value={entry?.key??'local'} onChange={e=>choose(e.target.value)}>{catalog.map(c=><option key={c.key} value={c.key}>{c.graph.name}</option>)}{local&&<option value="local">{local.name} (내 CSV)</option>}</NativeSelect>
  <div className="topActions ml-auto flex min-w-0 items-center gap-1.5">
   <Button variant="outline" className="searchTrigger w-64 justify-start gap-2 rounded-full bg-background px-3.5 font-normal text-muted-foreground shadow-none hover:text-foreground" onClick={()=>showPalette(true)} aria-label="명령과 노드 검색" aria-keyshortcuts={isMac?'Meta+K':'Control+K'}><Search aria-hidden="true"/><span className="searchHint flex-1 text-left">검색과 명령</span><Kbd className="kbd">{kbd}</Kbd></Button>
   {import.meta.env.VITE_PRIVATE_PROJECTS!=='false'&&<CloudMenu session={cloud} getSnapshot={()=>({graph:g,view:getView()})} onRestore={onRestore}/>}
   <SessionMenu graph={g} getView={getView} onRestore={onRestore}/>
   <Tooltip content="사용 안내"><Button asChild variant="ghost" size="icon" className="headerLink rounded-full"><a href="/docs/" target="_blank" rel="noreferrer" aria-label="사용 안내 문서"><BookOpen aria-hidden="true"/></a></Button></Tooltip>
   <Tooltip content="GitHub 저장소"><Button asChild variant="ghost" size="icon" className="headerLink rounded-full [&_svg]:size-4"><a href="https://github.com/oksure/netview" target="_blank" rel="noreferrer" aria-label="GitHub 저장소"><GitHubMark/></a></Button></Tooltip>
   <Tooltip content={`테마: ${themeLabels[theme.preference]}`}><Button variant="ghost" size="icon" className="themeToggle rounded-full" onClick={theme.cycle} aria-label={`테마: ${themeLabels[theme.preference]}`}><ThemeIcon aria-hidden="true"/></Button></Tooltip>
   <Button className="csvButton rounded-full px-4" onClick={open} aria-label="CSV 열기"><Upload aria-hidden="true"/><span className="buttonLabel">CSV 열기</span></Button>
  </div>
 </header>
 {banner}
 <main className="workspace">
 <aside className="library flex min-h-0 min-w-0 flex-col overflow-hidden bg-sidebar" aria-label="데이터셋과 노드 목록">
  <section className="datasetCard px-3 pb-3 pt-1">
   <Card className="gap-0 overflow-hidden">
    <CardHeader className="gap-2 pb-3">
     <div className="flex items-center gap-1.5"><Badge variant="secondary">{entry?'예제 데이터':'내 CSV'}</Badge><Badge variant="secondary">{directionLabel}</Badge></div>
     <h2 className="min-w-0 break-words text-base font-semibold leading-snug tracking-tight">{g.name}</h2>
     {entry?.typeNote&&<CardDescription className="typeNote text-xs leading-relaxed">{entry.typeNote}</CardDescription>}
    </CardHeader>
    <dl className="stats grid grid-cols-2 border-t [&>div]:border-b [&>div:nth-child(odd)]:border-r [&>div:nth-last-child(-n+2)]:border-b-0">
     {[['노드',g.nodes.length],['엣지',g.edges.length],['유형',typeOrder.size],['관계',relations.length]].map(([k,v])=><div key={k} className="min-w-0 px-4 py-2.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mt-1 text-xl font-semibold leading-none tracking-tight tabular-nums">{num(v)}</dd></div>)}
    </dl>
   </Card>
   <ul className="docLinks mt-2 grid gap-px">
    {entry?.url&&<li><a className={docLink} href={entry.url} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true"/>원자료 출처</a></li>}
    {entry&&entry.key!=='orbit'&&<li><a className={docLink} href="/dataset-notices.txt" target="_blank" rel="noreferrer"><FileText aria-hidden="true"/>데이터 설명과 이용 조건</a></li>}
    <li><a className={docLink} href="/docs/#privacy" target="_blank" rel="noreferrer"><ShieldCheck aria-hidden="true"/>데이터 처리 안내</a></li>
   </ul>
  </section>
  <section className="nodeIndex flex min-h-0 flex-1 flex-col px-3 pt-2">
   <div className="mb-2 flex h-6 items-center justify-between px-2"><h3 className="text-xs font-medium text-muted-foreground">노드</h3><span className="font-mono text-[11px] tabular-nums text-muted-foreground">{num(filtered.length)}</span></div>
   <div className="searchField relative mb-2"><Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/><Input ref={searchRef} className="h-9 bg-background pl-8 pr-9 text-[13px]" value={query} onChange={e=>search(e.target.value)} placeholder="이름 또는 ID 검색" aria-label="노드 검색" aria-keyshortcuts="/"/><Kbd className="kbd absolute right-1.5 top-1/2 -translate-y-1/2">/</Kbd></div>
   <nav className="nodeList flex min-h-[120px] flex-1 flex-col gap-px overflow-auto pb-3" aria-label="노드 목록">{filtered.slice(0,nodeLimit).map(n=><button type="button" className={cn('flex h-8 w-full flex-none items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-ink-2 outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40',n.id===id&&'bg-sidebar-accent font-medium text-foreground')} aria-current={n.id===id?'true':undefined} key={n.id} onClick={()=>go(n.id)}><i className="swatch size-2 flex-none rounded-full" style={{background:types.get(n.type)}} aria-hidden="true"/><span className="min-w-0 flex-1 truncate">{n.label}</span><span className="font-mono text-[11px] tabular-nums text-muted-foreground">{idx.adjacent.get(n.id).length}</span></button>)}
    {!filtered.length&&<p className="px-2 py-3 text-xs text-muted-foreground">‘{query}’와 일치하는 노드가 없습니다.</p>}
    {filtered.length>nodeLimit&&<Button variant="ghost" size="sm" className="justify-start text-primary" onClick={()=>moreNodes(n=>n+80)}>노드 80개 더 보기</Button>}</nav>
  </section>
  <p className="supportNote flex-none px-5 py-3 text-[11.5px] leading-relaxed text-muted-foreground">누구나 무료로 쓰는 공개 도구입니다. <a className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline" href="/docs/" target="_blank" rel="noreferrer">사용 안내</a> <a className="ml-1.5 whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline" href="https://github.com/oksure/netview" target="_blank" rel="noreferrer">소스 코드</a></p>
 </aside>
 <section className="center flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-canvas shadow-sm" aria-label="탐색 화면">
  <div className="centerBar flex min-h-12 flex-none items-center justify-between gap-3 border-b bg-background px-3">
   <nav className="trail flex min-w-0 flex-1 items-center gap-1.5" aria-label="탐색 경로">
    <Tooltip content="처음 화면 (H)"><Button variant="ghost" size="icon-sm" onClick={home} aria-label="처음 화면"><House aria-hidden="true"/></Button></Tooltip>
    <Tooltip content="이전 노드 ([)"><Button variant="ghost" size="icon-sm" disabled={path.length<2} onClick={()=>back()} aria-label="이전 노드"><ArrowLeft aria-hidden="true"/></Button></Tooltip>
    <ol className="flex min-w-0 items-center gap-0.5 overflow-hidden text-[13px] text-muted-foreground">{hidden>0&&<li className="px-1" aria-label={`앞선 노드 ${hidden}개`}>…</li>}{crumbs.map((k,i)=>{const last=i===crumbs.length-1;return <li key={path.length-crumbs.length+i} className="flex min-w-0 items-center gap-0.5">{(i>0||hidden>0)&&<ChevronRight className="size-3.5 flex-none text-faint" aria-hidden="true"/>}<button type="button" className={cn('h-7 max-w-[190px] truncate rounded-md px-1.5 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40',last&&'font-medium text-foreground')} aria-current={last?'page':undefined} onClick={()=>back(path.length-crumbs.length+i)}>{idx.nodes.get(k).label}</button></li>})}</ol>
   </nav>
   <Segmented className="tabs flex-none" aria-label="보기 전환">
    <SegmentedItem active={tab==='map'} onClick={()=>selectTab('map')}><Network aria-hidden="true"/>그래프</SegmentedItem>
    <SegmentedItem active={tab==='table'} onClick={()=>selectTab('table')}><Table2 aria-hidden="true"/>관계 표</SegmentedItem>
    {entry?.key==='supply'&&<SegmentedItem active={tab==='compare'} onClick={()=>selectTab('compare')}><GitCompare aria-hidden="true"/>두 기업 비교</SegmentedItem>}
    {entry?.key==='model'&&<SegmentedItem active={tab==='model'} onClick={()=>selectTab('model')}><Layers aria-hidden="true"/>모델 비교</SegmentedItem>}
   </Segmented>
  </div>
  <div className="plot" hidden={tab!=='map'}>
   <div data-overlay className="toolbar absolute left-3 top-3 z-[3] flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1 rounded-xl border bg-background/90 p-1 shadow-md backdrop-blur-md" role="toolbar" aria-label="그래프 도구">
    <label className="toolSelect flex items-center gap-1.5 pl-1.5 text-xs font-medium text-muted-foreground"><span className="toolLabel">범위</span><NativeSelect size="sm" wrapperClassName="flex-1" className="border-transparent bg-transparent shadow-none" aria-label="탐색 범위" value={scope} onChange={e=>setScope(e.target.value)}><option value="all" disabled={!canShowAll(g)}>전체{!canShowAll(g)?' (크기 제한)':''}</option><option value="ego">선택 노드 주변</option></NativeSelect></label>
    <label className="toolSelect flex items-center gap-1.5 pl-1.5 text-xs font-medium text-muted-foreground"><span className="toolLabel">배치</span><NativeSelect size="sm" wrapperClassName="flex-1" className="border-transparent bg-transparent shadow-none" aria-label="레이아웃" value={mode} onChange={e=>setMode(e.target.value)}><option value="force">힘 기반</option><option value="circle">원형</option>{typeOrder.size>=2&&typeOrder.size<=8&&<option value="columns">유형별 열</option>}</NativeSelect></label>
    <Separator orientation="vertical" className="toolDivider mx-0.5 h-5"/>
    <Tooltip content={frozen?'자동 배치 재개':'자동 배치 정지'}><Button variant="ghost" size="icon-sm" className={toolBtn} aria-label="배치 정지" aria-pressed={frozen} disabled={mode!=='force'} onClick={()=>freeze(v=>!v)}>{frozen?<Play aria-hidden="true"/>:<Pause aria-hidden="true"/>}</Button></Tooltip>
    <Tooltip content="선택 노드 고정 (P)"><Button variant="ghost" size="icon-sm" className={toolBtn} aria-label="선택 노드 핀 전환" onClick={()=>togglePin(v=>v+1)}><Pin aria-hidden="true"/></Button></Tooltip>
    <Tooltip content="고정 모두 해제"><Button variant="ghost" size="sm" className={cn(toolBtn,'w-auto gap-1 px-2')} aria-label="모든 핀 해제" disabled={!pins} onClick={()=>clearPins(v=>v+1)}><PinOff aria-hidden="true"/><span className="font-mono text-[11px] tabular-nums">{pins}</span></Button></Tooltip>
    <Tooltip content="노드 이름 (L)"><Button variant="ghost" size="icon-sm" className={toolBtn} aria-label="노드 이름 표시" aria-pressed={labels} onClick={()=>setLabels(v=>!v)}><Tags aria-hidden="true"/></Button></Tooltip>
   </div>
   {entry&&<div data-overlay className="shareBox absolute bottom-3 right-14 z-[3] flex max-w-[calc(100%-80px)] items-center gap-2"><Button variant="outline" size="sm" className="shareSample rounded-full bg-background/90 shadow-sm backdrop-blur-md" onClick={shareSample} aria-label="예제 링크 복사">{linkStatus==='복사됨'?<Check aria-hidden="true"/>:<Link2 aria-hidden="true"/>}<span className="shareLabel">{linkStatus==='복사됨'?'복사됨':'링크 복사'}</span></Button>{linkStatus&&linkStatus!=='복사됨'&&<span className="max-w-[280px] break-all rounded-md border bg-background px-2 py-1 text-xs" role="status">{linkStatus}</span>}{linkStatus==='복사됨'&&<span className="sr-only" role="status">링크를 복사했습니다</span>}</div>}
   <ForceGraphCanvas key={camera.rev} initialLayout={camera.snapshot} layoutRef={layoutRef} data={graph} selectedNodeId={id} onNodeClick={n=>go(n.id)} directed={g.directed} showLabels={labels} mode={mode} frozen={frozen} fitTrigger={fit} pinTrigger={pin} unpinTrigger={unpin} onPinsChange={countPins} linkDistance={70} chargeStrength={-120} palette={canvasPalette}/>
   <div data-overlay className="legend absolute bottom-3 left-3 z-[2] select-none max-w-[min(440px,calc(100%-250px))] rounded-xl border bg-background/90 px-3 py-2 shadow-sm backdrop-blur-md" aria-label="범례">
    <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-xs text-ink-2">{[...types].slice(0,8).map(([t,c])=><li key={t} className="inline-flex min-w-0 items-center gap-1.5 break-all"><i className="swatch size-2 flex-none rounded-full" style={{background:c}} aria-hidden="true"/>{t}</li>)}{types.size>8&&<li className="text-muted-foreground">외 {types.size-8}개 유형</li>}</ul>
    {scale&&<p className="weightKey mt-1.5 flex items-center gap-1.5 text-[11px] leading-tight tabular-nums text-muted-foreground" aria-label={`선 굵기는 가중치를 나타냅니다. 범위 ${num(scale.lo)}에서 ${num(scale.hi)}`}><span className="mr-0.5">선 굵기 = 가중치</span><i className="inline-block w-5 bg-ink-2/75" style={{height:scale.width(scale.lo)}} aria-hidden="true"/><span className="font-mono">{num(scale.lo)}</span><i className="inline-block w-5 bg-ink-2/75" style={{height:scale.width((scale.lo+scale.hi)/2)}} aria-hidden="true"/><i className="inline-block w-5 bg-ink-2/75" style={{height:scale.width(scale.hi)}} aria-hidden="true"/><span className="font-mono">{num(scale.hi)}</span></p>}
    <p className="mt-1 text-[11px] leading-tight tabular-nums text-muted-foreground">{num(graph.nodes.length)}개 노드, {num(graph.links.length)}개 엣지 표시{graph.omitted>0&&`, ${num(graph.omitted)}개 노드 생략`}</p>
   </div>
   <Tooltip content="화면 맞춤 (F)" side="top" align="end"><Button data-overlay variant="outline" size="icon" className="fit absolute bottom-3 right-3 z-[3] rounded-full bg-background/90 shadow-sm backdrop-blur-md" aria-label="화면 맞춤" onClick={()=>setFit(v=>v+1)}><LocateFixed aria-hidden="true"/></Button></Tooltip>
  </div>
  {tab==='table'&&<div className="tablewrap min-h-0 flex-1 overflow-auto p-4"><div className="overflow-hidden rounded-xl border bg-background shadow-xs"><table className="dataTable w-full border-collapse text-[13px]"><thead><tr className="border-b">{[entry?'변환 행':'CSV 행','출발','관계','도착'].map((h,i)=><th key={h} scope="col" className="sticky top-0 z-[1] h-10 whitespace-nowrap bg-muted/60 px-3 text-left text-xs font-medium text-muted-foreground backdrop-blur">{h}{i===0&&<sup>1</sup>}</th>)}{weighted&&<th scope="col" className="sticky top-0 z-[1] h-10 bg-muted/60 px-3 text-right text-xs font-medium text-muted-foreground backdrop-blur">가중치</th>}</tr></thead><tbody>{visibleRows.slice(0,rowLimit).map((e,i)=><tr key={i} className="border-b transition-colors last:border-0 hover:bg-muted/50"><td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">#{e.row}</td><td className="px-3 py-2.5 break-all"><button type="button" className={tableLink} onClick={()=>go(e.source)}>{idx.nodes.get(e.source).label}</button></td><td className="px-3 py-2.5">{e.relation||<span className="text-muted-foreground">{BLANK_RELATION}</span>}</td><td className="px-3 py-2.5 break-all"><button type="button" className={tableLink} onClick={()=>go(e.target)}>{idx.nodes.get(e.target).label}</button></td>{weighted&&<td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">{e.weight??'–'}</td>}</tr>)}</tbody></table>{!visibleRows.length&&<p className="px-3 py-4 text-xs text-muted-foreground">연결된 엣지가 없습니다.</p>}</div>{visibleRows.length>rowLimit&&<Button variant="outline" size="sm" className="mt-3" onClick={()=>moreRows(v=>v+40)}>40행 더 보기</Button>}<p className="mt-2.5 text-xs text-muted-foreground"><sup>1</sup> {entry?'예제를 CSV로 바꿨다고 가정한 변환 레코드 번호입니다. 원출처의 행이나 줄 번호가 아닙니다.':'헤더를 포함한 CSV 레코드 번호입니다.'}</p></div>}
  {tab==='compare'&&entry?.key==='supply'&&<Compare g={g} converted state={comparison} onChange={setComparison} onSelect={k=>{go(k);selectTab('map')}}/>}
  {tab==='model'&&entry?.key==='model'&&<ModelDemo g={g} onSelect={k=>{go(k);selectTab('map')}}/>}
 </section>
 <aside className="inspector flex min-h-0 min-w-0 flex-col gap-3 overflow-auto bg-sidebar px-3 pb-3 pt-1" aria-label="선택한 노드">
  <Card as="section" className="px-4 pb-4 pt-4">
   <Badge variant="outline" className="max-w-full"><i className="swatch size-2 flex-none rounded-full" style={{background:types.get(node.type)}} aria-hidden="true"/><span className="truncate">{node.type}</span></Badge>
   <h2 data-testid="focus" className="mb-0.5 mt-2.5 min-w-0 break-words text-[22px] font-semibold leading-tight tracking-tight">{node.label}</h2>
   {node.id!==node.label&&<p className="text-xs text-muted-foreground">ID <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11.5px] text-ink-2">{node.id}</code></p>}
   <dl className="nodeStats mt-4 grid auto-cols-fr grid-flow-col divide-x overflow-hidden rounded-lg border bg-muted/30">
    {[['이웃',allPeers],['엣지',rows.length],...(weighted?[['가중치 합',strength]]:[]),...(idx.hasDirection?[['들어옴',flow.inn],['나감',flow.out]]:[])].map(([k,v])=><div key={k} className="min-w-0 px-3 py-2"><dt className="truncate text-[11px] text-muted-foreground">{k}</dt><dd className="mt-1 text-base font-semibold leading-none tabular-nums">{num(v)}</dd></div>)}
   </dl>
  </Card>
  <Card className="px-4 py-4">
   <div className="mb-3 flex items-start justify-between gap-2"><div className="grid gap-1"><h3 className="text-sm font-semibold leading-none">직접 연결</h3><p className="text-xs text-muted-foreground">{weighted?'가중치가 큰 순서':'CSV 순서'}로 정렬</p></div><Badge variant="secondary" className="tabular-nums">{num(peers.length)}</Badge></div>
   {relations.length>1&&<label className="relationPicker mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground"><span>관계</span><NativeSelect size="sm" wrapperClassName="flex-1" value={relation} aria-label="표시 관계" onChange={e=>{filterRelation(e.target.value);setExpanded(collapse);moreRows(40);morePeers(40)}}><option value="">전체</option>{relations.map(r=><option key={r}>{r}</option>)}</NativeSelect></label>}
   <div className="peers -mx-2 max-h-[248px] overflow-auto">{peers.slice(0,peerLimit).map(k=>{const p=idx.nodes.get(k),on=expanded.includes(k);return <div className="group/peer flex items-center gap-0.5" key={k}><button type="button" data-peer className="flex min-h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] leading-snug text-ink-2 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40" onClick={()=>go(k)}><i className="swatch size-2 flex-none rounded-full" style={{background:types.get(p.type)}} aria-hidden="true"/><span className="min-w-0 flex-1 truncate">{p.label}</span>{weighted&&<em className="font-mono text-[11px] not-italic tabular-nums text-muted-foreground" title="이 노드와 잇는 엣지의 가중치 합">{num(tie.get(k))}</em>}<ChevronRight className="size-3.5 text-faint opacity-0 group-hover/peer:opacity-100" aria-hidden="true"/></button><Tooltip content={on?'이웃 접기':'중심을 유지하고 이웃 펼치기'} side="left"><Button variant="ghost" size="icon-sm" className={toolBtn} aria-label={'이웃 펼치기: '+p.label} aria-pressed={on} disabled={!on&&expanded.length>=20} onClick={()=>branch(k)}>{on?<Minus aria-hidden="true"/>:<GitBranch aria-hidden="true"/>}</Button></Tooltip></div>})}
    {peers.length>peerLimit&&<Button variant="ghost" size="sm" className="text-primary" onClick={()=>morePeers(n=>n+40)}>이웃 40개 더 보기</Button>}
    {!peers.length&&<p className="px-2 py-3 text-xs text-muted-foreground">{relation?'이 관계로 연결된 노드가 없습니다.':'연결된 노드가 없습니다.'}</p>}</div>
  </Card>
  <details className="group/attr rounded-xl border bg-card px-4 py-3 shadow-xs"><summary className="flex min-h-6 cursor-pointer list-none items-center gap-2 text-sm font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden"><span className="flex-1">원본 속성</span><Badge variant="secondary" className="tabular-nums">{Object.keys(node.attrs||{}).length}</Badge><ChevronDown className="size-4 text-muted-foreground transition-transform group-open/attr:rotate-180" aria-hidden="true"/></summary>{Object.keys(node.attrs||{}).length?<dl className="mt-3 grid grid-cols-[minmax(72px,auto)_minmax(0,1fr)] overflow-hidden rounded-lg border text-xs [&>*]:border-b [&>*:nth-last-child(-n+2)]:border-b-0">{Object.entries(node.attrs||{}).map(([k,v])=><React.Fragment key={k}><dt className="min-w-0 break-all border-r bg-muted/60 px-2.5 py-2 text-muted-foreground">{k}</dt><dd className="m-0 min-w-0 break-all px-2.5 py-2">{fmt(v)}</dd></React.Fragment>)}</dl>:<p className="pt-2.5 text-xs text-muted-foreground">속성이 없습니다.</p>}</details>
  <section className="ask rounded-xl border bg-card px-4 py-4 shadow-xs" aria-labelledby="ask-title">
   <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div className="grid gap-1"><h3 id="ask-title" className="flex items-center gap-2 text-sm font-semibold leading-none"><Sparkles className="size-4 text-primary" aria-hidden="true"/>이 노드에 질문</h3><p className="text-xs text-muted-foreground">답과 근거는 이 기기에서 계산</p></div><Switch label="AI 허용" checked={aiAllowed} disabled={busy} onChange={e=>setAllowed(e.target.checked)}/></div>
   {!signedOut&&<div className="mb-2.5 flex flex-wrap gap-1.5">{['직접 연결된 노드는?','관계 유형별 건수는?'].map(q=><Button key={q} variant="outline" size="xs" className="rounded-full px-2.5 font-normal text-ink-2 shadow-none hover:border-brand-line hover:bg-brand-soft hover:text-primary" onClick={()=>{setQuestion(q);composer.current?.focus()}}>{q}</Button>)}</div>}
   {signedOut?<div className="signInGate grid gap-2.5 rounded-2xl border border-dashed bg-muted/40 px-4 py-4"><p className="text-[13px] leading-relaxed text-ink-2">AI 질문은 로그인한 뒤 쓸 수 있습니다. 그래프 탐색, 관계 표, 저장한 파일 열기는 로그인 없이 그대로 쓸 수 있습니다.</p><div className="flex flex-wrap gap-2">{providers.map(p=><Button key={p} variant="outline" size="sm" className="rounded-full bg-background" disabled={cloud.busy} onClick={()=>cloud.signIn(p)}>{p==='github'?'GitHub':'Google'}로 로그인</Button>)}</div>{cloud.error&&<p className="text-xs text-warn">{cloud.error}</p>}</div>:<form className="composer rounded-2xl border border-input bg-background shadow-sm transition-[box-shadow,border-color] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/25 has-[textarea:disabled]:bg-muted" onSubmit={e=>{e.preventDefault();ask(question)}}><textarea ref={composer} maxLength={400} className="block min-h-20 w-full resize-none border-0 bg-transparent px-3 pb-1 pt-2.5 text-[13px] leading-relaxed outline-none placeholder:text-faint disabled:cursor-not-allowed" placeholder={aiAllowed?`${node.label}에 대해 물어보세요`:'AI 전송이 꺼져 있습니다'} aria-label="AI 질문" value={question} disabled={!aiAllowed} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();ask(question)}}}/><div className="flex items-center justify-between px-3 pb-2 pt-1"><span className="font-mono text-[11px] tabular-nums text-muted-foreground">{question.length}/400</span><Button type="submit" size="icon-sm" className="send rounded-full" aria-label="질문 보내기" disabled={!aiAllowed||busy||!question.trim()}>{busy?<Loader2 className="animate-spin" aria-hidden="true"/>:<ArrowUp aria-hidden="true"/>}</Button></div></form>}
   <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted-foreground"><Info className="mt-0.5 size-3.5 flex-none" aria-hidden="true"/>{aiAllowed?(relation?'표시 필터와 상관없이 전체 연결에서 계산합니다. ':'')+'질문 문장만 AI로 보내고, 답과 근거는 이 기기에서 계산합니다.':'외부 AI 전송이 꺼져 있습니다.'}</p>
   <div role="status" aria-live="polite">{busy&&<div className="mt-3 grid gap-2.5 rounded-xl border p-4" aria-label="질문 해석 중">{['w-2/5','w-11/12','w-3/4'].map(w=><span key={w} className={cn('h-2.5 animate-pulse rounded-full bg-muted',w)}/>)}</div>}{warning&&<p className="mt-3 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-xs text-warn">{warning}</p>}{answer&&!busy&&<article className="mt-3 rounded-xl bg-muted/60 px-4 py-3 break-words"><p className="mb-1.5 text-xs text-muted-foreground">{answer.q}</p><h4 className="mb-1.5 text-sm font-semibold leading-snug">{answer.title}</h4><p className="whitespace-pre-line text-[13px] leading-relaxed text-ink-2">{answer.body}</p>{answer.plan&&<Button variant="link" size="xs" className="mt-1.5 h-6 px-0" onClick={recompute}><RotateCcw aria-hidden="true"/>AI 없이 다시 계산</Button>}{answer.refs.length>0&&<details className="mt-2 border-t pt-2"><summary className="cursor-pointer text-xs font-medium text-ink-2">근거 {answer.refs.length}건 보기</summary>{answer.rowIds ? <ul className="mt-2 grid list-none gap-1 p-0 text-xs">{g.edges.filter(e=>answer.rowIds.includes(e.row)).map(e=><li key={e.row} className="rounded-md bg-background px-2 py-1.5 leading-snug"><span className="mr-1 font-mono text-[11px] text-muted-foreground">#{e.row}</span> {idx.nodes.get(e.source).label} {(e.directed??g.directed)?'→':'↔'} {idx.nodes.get(e.target).label} <span className="text-muted-foreground">{e.relation||BLANK_RELATION}</span></li>)}</ul> : <p className="mt-2 text-xs"><span className="font-mono">{node.id}</span> {node.label}</p>}<p className="mt-1.5 break-all font-mono text-[11px] leading-relaxed text-faint">{answer.refs.join(', ')}</p></details>}</article>}</div>
  </section>
 </aside>
 </main>
 {palette&&<CommandPalette items={paletteItems} nodes={paletteNodes} onClose={()=>showPalette(false)}/>}
 </div></TooltipProvider>
}
function App(){
 const theme=useTheme(),cloud=useCloudSession({enabled:import.meta.env.VITE_PRIVATE_PROJECTS!=='false'})
 const [seed]=useState(()=>sampleView(window.location.hash,catalog))
 const [key,select]=useState(seed?.key??'lesmis'),[local,setLocal]=useState(null),[open,show]=useState(false),[revision,bump]=useState(0),[restore,setRestore]=useState(seed?.view??{})
 const entry=catalog.find(c=>c.key===key),g=entry?.graph??local
 // /<handle>/<slug> opens a shared project read-only. Leaving it (another dataset, a file,
 // a saved project) returns the address to / so a reload does not reopen the share.
 const [shareTarget]=useState(()=>sharePath(window.location.pathname))
 const [shared,setShared]=useState(()=>shareTarget&&{...shareTarget,state:'loading'})
 function leaveShare(){if(window.location.pathname!=='/')window.history.replaceState(null,'','/'+window.location.hash);setShared(null)}
 function switchTo(k){setRestore({});select(k);if(window.location.hash)window.history.replaceState(null,'',window.location.pathname+window.location.search)}
 function restoreProject({graph,view},keepShare=false){
   if(!keepShare)leaveShare()
   const builtIn=view?.path?canonicalSourceKey(graph):null
   if(!builtIn)setLocal(graph)
   switchTo(builtIn??'local');setRestore(view??{});bump(v=>v+1);show(false)
 }
 useEffect(()=>{
   if(!shareTarget)return
   // A shared project is for people who have the link, not for search engines.
   const robots=document.createElement('meta');robots.name='robots';robots.content='noindex, nofollow';document.head.append(robots)
   let live=true
   loadShare(shareTarget.handle,shareTarget.slug)
     .then(({name,session})=>{if(!live)return;restoreProject({graph:session.graph,view:session.view},true);setShared({...shareTarget,name,state:'ready'})})
     .catch(error=>{if(live)setShared({...shareTarget,state:error?.status===429?'busy':'missing'})})
   return ()=>{live=false;robots.remove()}
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[shareTarget])
 const banner=shared&&<div className="shareBanner flex flex-none flex-wrap items-center gap-x-3 gap-y-1.5 border-y bg-brand-soft px-4 py-2 text-[13px] text-ink-2" role="status">
   <Link2 className="size-4 flex-none text-primary" aria-hidden="true"/>
   <span className="min-w-0 flex-1">{shared.state==='loading'?'공유된 프로젝트를 여는 중입니다.':shared.state==='missing'?'이 공유 링크를 열 수 없습니다. 공유가 멈췄거나 주소가 바뀌었을 수 있습니다.':shared.state==='busy'?'잠시 너무 많이 열었습니다. 1분 뒤에 다시 열어 주세요.':<><strong className="font-semibold text-foreground">{shared.handle}</strong>님이 공유한 프로젝트{shared.name&&<> <strong className="font-semibold text-foreground">{shared.name}</strong></>}입니다. 둘러보며 바꾼 내용은 공유 링크에 저장되지 않습니다.</>}</span>
   <Button variant="outline" size="sm" className="rounded-full bg-background" onClick={()=>{leaveShare();switchTo('lesmis')}}>예제로 가기</Button>
 </div>
 return <><Workspace key={key+':'+revision} g={g} local={local} entry={entry} choose={k=>{leaveShare();switchTo(k)}} restored={restore} onRestore={restoreProject} open={()=>show(true)} theme={theme} blocked={open} cloud={cloud} banner={banner}/>{open&&<Import onClose={()=>show(false)} onLoad={graph=>restoreProject({graph})}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>)
