import React,{useMemo,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Network,Upload,Search,Waypoints,ArrowUpRight,ArrowLeft,LocateFixed,Table2,Sparkles,ArrowUp,Database,Layers,ChevronRight,Focus,SlidersHorizontal,Pause,Play,Pin,PinOff,Tags,BookOpen} from 'lucide-react'
import ForceGraphCanvas from './ForceGraphCanvas'
import Import from './Import'
import {catalog} from './datasets'
import {canShowAll,projectGraph} from './viewGraph'
import {indexGraph,inquire,other} from './inquiry'
import './style.css'
import './layoutbar.css'

const colors=['#378c78','#cd795d','#688dcc','#a081aa','#aa8b43','#699eaa']
const fmt=v=>String(v??'')
function Workspace({g,open,entry,choose,local}){
 const initial=entry?.key==='lesmis'?(g.nodes.find(n=>n.label==='Valjean')?.id??g.nodes[0].id):g.nodes[0].id
 const [path,setPath]=useState([initial]),[query,search]=useState(''),[tab,selectTab]=useState('map'),[fit,setFit]=useState(0)
 const [scope,setScope]=useState(entry&&canShowAll(g)?'all':'ego'),[mode,setMode]=useState('force'),[frozen,freeze]=useState(false)
 const [unpin,clearPins]=useState(0),[pin,togglePin]=useState(0),[pins,countPins]=useState(0),[labels,setLabels]=useState(true)
 const [question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[answers,setAnswers]=useState(new Map()),[warning,setWarning]=useState('')
 const lock=useRef(false)
 const idx=useMemo(()=>indexGraph(g),[g]), id=path.at(-1), node=idx.nodes.get(id), rows=idx.adjacent.get(id)
 const peers=useMemo(()=>[...new Set(rows.map(e=>other(e,id)).filter(k=>k!==id))],[rows,id])
 const types=useMemo(()=>new Map([...new Set(g.nodes.map(n=>n.type))].map((t,i)=>[t,colors[i%colors.length]])),[g])
 const weighted=useMemo(()=>g.edges.some(e=>typeof e.weight==='number'),[g])
 const graphFocus=scope==='all'?null:id
 const graph=useMemo(()=>projectGraph(g,idx,types,graphFocus),[g,idx,types,graphFocus])
 const filtered=useMemo(()=>g.nodes.filter(n=>(n.label+' '+n.id).toLowerCase().includes(query.toLowerCase())).slice(0,80),[g,query])
 const [rowLimit,moreRows]=useState(40)
 function go(to){if(to===id)return;setPath(p=>[...p,to]);setQuestion('');setWarning('');moreRows(40)}
 function back(){setPath(p=>p.length>1?p.slice(0,-1):p);setQuestion('');setWarning('');moreRows(40)}
 async function ask(q){
   if(lock.current||!q.trim())return;lock.current=true;setBusy(true);setWarning('')
   try {
     const r=await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q.trim()}),signal:AbortSignal.timeout(35000)})
     if(!r.ok)throw Error(r.status===429?'오늘의 AI 체험 한도에 도달했습니다. 그래프 탐색은 계속할 수 있습니다.':'AI에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
     const {op}=await r.json();const result=inquire(idx,id,op)
     setAnswers(prev=>new Map(prev).set(id,{...result,q}));setQuestion('')
   } catch(e){setWarning(e.message)}finally{lock.current=false;setBusy(false)}
 }
 const answer=answers.get(id)
 return <>
 <header><a className="logo" href="./"><span><Network size={23}/></span>NetView <small>LAB</small></a><div className="dataActions"><label className="datasetPicker"><BookOpen size={15}/><select aria-label="데이터셋 선택" value={entry?.key??'local'} onChange={e=>choose(e.target.value)}>{catalog.map(c=><option key={c.key} value={c.key}>{c.graph.name}</option>)}{local&&<option value="local">{local.name} (내 CSV)</option>}</select></label><button className="primary" onClick={open}><Upload size={16}/> CSV 열기</button></div></header>
 <main>
 <aside className="library"><div className="overline"><Database size={14}/> DATASET</div><h2>{g.name}</h2><p className="muted">{entry?'예제':'로컬 CSV'} · {g.directed?'방향 그래프':'무방향 그래프'} {entry?.url&&<a href={entry.url} target="_blank" rel="noreferrer">출처 ↗</a>}</p>
 {entry&&entry.key!=='orbit'&&<a className="notice" href="/dataset-notices.txt" target="_blank" rel="noreferrer">데이터 설명 및 라이선스</a>}
 <div className="numbers"><div><b>{g.nodes.length.toLocaleString()}</b><span>Nodes</span></div><div><b>{g.edges.length.toLocaleString()}</b><span>Edges</span></div></div>
 <div className="indexHead"><span>노드 목록</span><span className="muted">{g.nodes.length}</span></div><label className="search"><Search size={16}/><input value={query} onChange={e=>search(e.target.value)} placeholder="이름 또는 ID 검색" aria-label="노드 검색"/></label>
 <nav aria-label="노드 목록">{filtered.map(n=><button className={n.id===id?'active':''} key={n.id} onClick={()=>go(n.id)}><i style={{background:types.get(n.type)}}/>{n.label}<ChevronRight size={14}/></button>)}{!filtered.length&&<p>검색 결과 없음</p>}</nav>
 </aside>
 <section className="center"><div className="viewHead"><div><div className="overline"><Waypoints size={14}/> EXPLORER</div><h1>Network explorer</h1></div><div className="tabs"><button title="그래프 보기" aria-pressed={tab==='map'} onClick={()=>selectTab('map')}><Network size={16}/>그래프</button><button title="근거 행 보기" aria-pressed={tab==='table'} onClick={()=>selectTab('table')}><Table2 size={16}/>관계 표</button></div></div>
 <div className="trail"><button className="icon" disabled={path.length<2} onClick={back} title="이전 노드" aria-label="이전 노드"><ArrowLeft size={16}/></button>
 {path.slice(-3).map((k,i,arr)=><React.Fragment key={i}>{i>0&&<ChevronRight size={12}/>}<button onClick={()=>{setPath(path.slice(0,path.length-arr.length+i+1));setWarning('')}}>{idx.nodes.get(k).label}</button></React.Fragment>)}</div>
 {tab==='map'&&<div className="layoutbar">
 <label><span>범위</span> <select aria-label="탐색 범위" value={scope} onChange={e=>setScope(e.target.value)}><option value="all" disabled={!canShowAll(g)}>전체{!canShowAll(g)?' (크기 제한)':''}</option><option value="ego">선택 노드 주변</option></select></label>
 <label><span>배치</span> <select aria-label="레이아웃" value={mode} onChange={e=>setMode(e.target.value)}><option value="force">Force · 힘 기반</option><option value="circle">Circle · 원형</option>{types.size>=2&&types.size<=8&&<option value="columns">유형별 열</option>}</select></label>
 <button aria-label="배치 정지" title={frozen?'자동 배치 재개':'현재 배치 정지'} aria-pressed={frozen} disabled={mode!=='force'} onClick={()=>freeze(v=>!v)}>{frozen?<Play size={15}/>:<Pause size={15}/>}</button>
 <button aria-label="선택 노드 핀 전환" title="선택 노드 고정 / 해제 (드래그해도 고정)" onClick={()=>togglePin(v=>v+1)}><Pin size={15}/></button>
 <button aria-label="모든 핀 해제" title="모든 노드 고정 해제" disabled={!pins} onClick={()=>clearPins(v=>v+1)}><PinOff size={15}/><span>{pins}</span></button>
 <button title="노드 이름" aria-label="노드 이름 표시" aria-pressed={labels} onClick={()=>setLabels(v=>!v)}><Tags size={15}/></button>
 </div>}
 <div className="plot" hidden={tab!=='map'}><ForceGraphCanvas data={graph} selectedNodeId={id} onNodeClick={n=>go(n.id)} directed={g.directed} showLabels={labels} mode={mode} frozen={frozen} fitTrigger={fit} pinTrigger={pin} unpinTrigger={unpin} onPinsChange={countPins} linkDistance={70} chargeStrength={-120}/>
 <button className="fit icon" title="화면 맞춤" aria-label="화면 맞춤" onClick={()=>setFit(v=>v+1)}><LocateFixed size={18}/></button></div>
 {tab==='table'&&<div className="tablewrap"><table><thead><tr><th>CSV 행¹</th><th>Source</th><th>관계</th><th>Target</th>{weighted&&<th>가중치</th>}</tr></thead><tbody>{rows.slice(0,rowLimit).map((e,i)=><tr key={i}><td>#{e.row}</td><td><button onClick={()=>go(e.source)}>{idx.nodes.get(e.source).label}</button></td><td>{e.relation}</td><td><button onClick={()=>go(e.target)}>{idx.nodes.get(e.target).label}</button></td>{weighted&&<td>{e.weight??"—"}</td>}</tr>)}</tbody></table>{!rows.length&&<p>연결된 엣지가 없습니다.</p>}{rows.length>rowLimit&&<button onClick={()=>moreRows(v=>v+40)}>다음 40개</button>}<small>¹ 헤더를 포함한 CSV 레코드 번호</small></div>}
 <div className="legend">{[...types].slice(0,8).map(([t,c])=><span key={t}><i style={{background:c}}/>{t}</span>)}<span className="muted">{graph.nodes.length} nodes · {graph.links.length} edges 표시</span></div>
 </section>
 <aside className="inspector"><div className="overline"><Focus size={14}/> NODE INSPECTOR</div><h2 data-testid="focus">{node.label}</h2><span className="type"><i style={{background:types.get(node.type)}}/>{node.type}</span>
 <div className="subhead"><Layers size={15}/>직접 연결 <b>{peers.length}</b></div><div className="peers">{peers.slice(0,80).map(k=><button key={k} onClick={()=>go(k)}><span>{idx.nodes.get(k).label}</span><ArrowUpRight size={14}/></button>)}{!peers.length&&<p className="muted">고립 노드</p>}</div>
 <details><summary><SlidersHorizontal size={14}/> 원본 속성</summary><dl>{Object.entries(node.attrs||{}).map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{fmt(v)}</dd></React.Fragment>)}</dl></details>
 <section className="ask"><div className="overline"><Sparkles size={15}/> GRAPH INQUIRY</div><h3>이 노드에 질문</h3><div className="examples">{['직접 연결된 노드는?','관계 유형별 건수는?'].map(q=><button key={q} onClick={()=>setQuestion(q)}>{q}</button>)}</div>
 <form onSubmit={e=>{e.preventDefault();ask(question)}}><textarea maxLength={400} placeholder="현재 노드에 대해 물어보세요" aria-label="AI 질문" value={question} onChange={e=>setQuestion(e.target.value)}/><button className="send" title="질문 보내기" aria-label="질문 보내기" disabled={busy||!question.trim()}><ArrowUp size={17}/></button></form>
 <small>질문만 AI에 전송합니다. CSV는 기기에 남습니다.</small><div role="status">{busy&&'질문 해석 중…'}{warning&&<p>{warning}</p>}{answer&&<article><small>{answer.q}</small><h4>{answer.title}</h4><p>{answer.body}</p>{answer.refs.length>0&&<details><summary>근거 · {answer.refs.join(' · ')}</summary>{answer.rowIds ? <ul>{g.edges.filter(e=>answer.rowIds.includes(e.row)).map(e=><li key={e.row}>#{e.row} {idx.nodes.get(e.source).label} {g.directed?'→':'↔'} {idx.nodes.get(e.target).label} ({e.relation||'유형 미지정'})</li>)}</ul> : <p>{node.id} · {node.label}</p>}</details>}</article>}</div></section>
 </aside></main>
 </>
}
function App(){
 const [key,select]=useState('lesmis'),[local,setLocal]=useState(null),[open,show]=useState(false),[revision,bump]=useState(0)
 const entry=catalog.find(c=>c.key===key),g=entry?.graph??local
 return <><Workspace key={key+':'+revision} g={g} local={local} entry={entry} choose={select} open={()=>show(true)}/>{open&&<Import onClose={()=>show(false)} onLoad={d=>{setLocal(d);select('local');bump(v=>v+1);show(false)}}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>)
