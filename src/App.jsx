import React,{useMemo,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {Network,Upload,Search,Waypoints,ArrowUpRight,ArrowLeft,LocateFixed,Table2,Sparkles,ArrowUp,Database,Layers,ChevronRight,Focus,SlidersHorizontal} from 'lucide-react'
import ForceGraphCanvas from './ForceGraphCanvas'
import Import from './Import'
import sample from './sample'
import {indexGraph,inquire,other} from './inquiry'
import './style.css'

const colors=['#378c78','#cd795d','#688dcc','#a081aa','#aa8b43','#699eaa']
const fmt=v=>String(v??'')
function Workspace({g,open,isSample}){
 const [path,setPath]=useState([g.nodes[0].id]),[query,search]=useState(''),[tab,selectTab]=useState('map'),[fit,setFit]=useState(0)
 const [question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[answers,setAnswers]=useState(new Map()),[warning,setWarning]=useState('')
 const lock=useRef(false)
 const idx=useMemo(()=>indexGraph(g),[g]), id=path.at(-1), node=idx.nodes.get(id), rows=idx.adjacent.get(id)
 const peers=useMemo(()=>[...new Set(rows.map(e=>other(e,id)).filter(k=>k!==id))],[rows,id])
 const types=useMemo(()=>new Map([...new Set(g.nodes.map(n=>n.type))].map((t,i)=>[t,colors[i%colors.length]])),[g])
 const graph=useMemo(()=>{
   const ids=[id,...peers.slice(0,80)], visible=new Set(ids)
   return {nodes:ids.map((k,i)=>{const n=idx.nodes.get(k);return {id:k,label:n.label,color:types.get(n.type),size:i===0?10:6}}),links:rows.filter(e=>visible.has(e.source)&&visible.has(e.target)).slice(0,400).map(e=>({source:e.source,target:e.target}))}
 },[id,peers,rows,idx,types])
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
 <header><a className="logo" href="./"><span><Network size={23}/></span>NetView <small>LAB</small></a><button className="primary" onClick={open}><Upload size={16}/> CSV 열기</button></header>
 <main>
 <aside className="library"><div className="overline"><Database size={14}/> DATASET</div><h2>{g.name}</h2><p className="muted">{isSample?'샘플 데이터':'로컬 CSV'} · {g.directed?'방향 그래프':'무방향 그래프'}</p>
 <div className="numbers"><div><b>{g.nodes.length.toLocaleString()}</b><span>Nodes</span></div><div><b>{g.edges.length.toLocaleString()}</b><span>Edges</span></div></div>
 <div className="indexHead"><span>노드 목록</span><span className="muted">{g.nodes.length}</span></div><label className="search"><Search size={16}/><input value={query} onChange={e=>search(e.target.value)} placeholder="이름 또는 ID 검색" aria-label="노드 검색"/></label>
 <nav aria-label="노드 목록">{filtered.map(n=><button className={n.id===id?'active':''} key={n.id} onClick={()=>go(n.id)}><i style={{background:types.get(n.type)}}/>{n.label}<ChevronRight size={14}/></button>)}{!filtered.length&&<p>검색 결과 없음</p>}</nav>
 </aside>
 <section className="center"><div className="viewHead"><div><div className="overline"><Waypoints size={14}/> EXPLORER</div><h1>Network explorer</h1></div><div className="tabs"><button title="그래프 보기" aria-pressed={tab==='map'} onClick={()=>selectTab('map')}><Network size={16}/>그래프</button><button title="근거 행 보기" aria-pressed={tab==='table'} onClick={()=>selectTab('table')}><Table2 size={16}/>관계 표</button></div></div>
 <div className="trail"><button className="icon" disabled={path.length<2} onClick={back} title="이전 노드" aria-label="이전 노드"><ArrowLeft size={16}/></button>
 {path.slice(-3).map((k,i,arr)=><React.Fragment key={i}>{i>0&&<ChevronRight size={12}/>}<button onClick={()=>{setPath(path.slice(0,path.length-arr.length+i+1));setWarning('')}}>{idx.nodes.get(k).label}</button></React.Fragment>)}</div>
 {tab==='map'?<div className="plot"><div className="plotnote"><span className="live"/>1-hop neighborhood</div><ForceGraphCanvas key={id} data={graph} selectedNodeId={id} onNodeClick={n=>go(n.id)} directed={g.directed} linkDistance={100} chargeStrength={-220} simResetTrigger={fit}/>
 <button className="fit icon" title="화면 맞춤" aria-label="화면 맞춤" onClick={()=>setFit(v=>v+1)}><LocateFixed size={18}/></button></div>:
 <div className="tablewrap"><table><thead><tr><th>CSV 행¹</th><th>Source</th><th>관계</th><th>Target</th></tr></thead><tbody>{rows.slice(0,rowLimit).map((e,i)=><tr key={i}><td>#{e.row}</td><td><button onClick={()=>go(e.source)}>{idx.nodes.get(e.source).label}</button></td><td>{e.relation}</td><td><button onClick={()=>go(e.target)}>{idx.nodes.get(e.target).label}</button></td></tr>)}</tbody></table>{!rows.length&&<p>연결된 엣지가 없습니다.</p>}{rows.length>rowLimit&&<button onClick={()=>moreRows(v=>v+40)}>다음 40개</button>}<small>¹ 헤더를 포함한 CSV 레코드 번호</small></div>}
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
function App(){const [g,set]=useState(sample),[open,show]=useState(false),[revision,bump]=useState(0);return <><Workspace key={revision} g={g} isSample={g===sample} open={()=>show(true)}/>{open&&<Import onClose={()=>show(false)} onLoad={d=>{set(d);bump(v=>v+1);show(false)}}/>}</>}
createRoot(document.getElementById('root')).render(<App/>)
