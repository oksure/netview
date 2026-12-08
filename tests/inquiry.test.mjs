import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexGraph,inquire,BLANK_RELATION} from '../src/inquiry.js'
import {buildGraph,parseCsv} from '../src/data.js'
import {createSession} from '../src/session.js'
const idx=indexGraph({directed:true,nodes:['a','b','c','x'].map(id=>({id,label:id})),edges:[['a','b'],['a','b'],['b','c'],['a','a']].map(([source,target],i)=>({source,target,relation:'knows',row:i+2}))})
test('counts unique peers and preserves parallel/self edges',()=>{assert.match(inquire(idx,'a','outgoing').title,/이웃 1개 . 엣지 3개/);assert.deepEqual(inquire(idx,'a','incoming').refs,['엣지 #5'])})
test('two-hop shortest path and isolated nodes',()=>{assert.match(inquire(idx,'a','twohop').body,/c/);assert.match(inquire(idx,'x','neighbors').title,/이웃 0개/)})

test('attribute refs identify inferred edge CSV provenance and omit missing rows',()=>{
  for(const [provenance,refs] of [
    [{row:4,rowSource:'edges'},['엣지 CSV #4']],
    [{row:3},['노드 CSV #3']],
    [{row:3,rowSource:'nodes'},['노드 CSV #3']],
    [{rowSource:'edges'},[]],
    [{},[]],
    [{row:null,rowSource:'edges'},[]],
  ]){
    const node={id:'a',label:'a',type:'Paper',attrs:{year:2020},...provenance}
    const answer=inquire(indexGraph({directed:false,nodes:[node],edges:[]}),'a','attributes')
    assert.deepEqual(answer.refs,refs)
    assert.equal(answer.body,'ID: a / 유형: Paper / year: 2020')
  }
})

const citationGraph={directed:true,nodes:[
  {id:'a',label:'Focus paper',attrs:{year:2018},row:2},
  {id:'b',label:'Boundary paper',attrs:{year:'2020'},row:3},
  {id:'c',label:'New paper',attrs:{year:2021},row:4},
  {id:'d',label:'Old paper',attrs:{year:2019},row:5},
  {id:'e',label:'Undated paper',attrs:{},row:6,year:2025},
  {id:'f',label:'Invalid year paper',attrs:{year:'2020-01-01'},row:7},
],edges:[
  ['b','a',2019],['b','a',2022],['c','a',2018],['a','c',2020],
  ['d','a',2021],['e','a',2021],['f','a',null],['a','a',2022],
  ['a','b',2017],['a','e',2022],['b','c',2021],
].map(([source,target,year],i)=>({source,target,year,row:i+2,relation:'cites'}))}
const citations=indexGraph(citationGraph)
const filter=(target,operator='gte',year=2020)=>({target,operator,year})

test('citation paper years filter peer attrs, not citation dates or the selected paper year',()=>{
  const before=structuredClone(citationGraph)
  const answer=inquire(citations,'a','incoming',filter('peer'))
  assert.match(answer.title,/이웃 2개 . 엣지 3개.*상대 노드 연도 >= 2020/)
  assert.equal(answer.body,'Boundary paper, New paper\n연도 미상 또는 유효하지 않은 연결 2개 제외')
  assert.deepEqual(answer.rowIds,[2,3,4])
  assert.deepEqual(answer.refs,['엣지 #2','엣지 #3','엣지 #4','노드 CSV #3','노드 CSV #4'])
  assert.deepEqual(citationGraph,before)
})

test('edge years are explicit, independent of peer attributes, and preserve self edges',()=>{
  const answer=inquire(citations,'a','incoming',filter('edge'))
  assert.match(answer.title,/이웃 3개 . 엣지 4개.*엣지 연도 >= 2020/)
  assert.deepEqual(answer.rowIds,[3,6,7,9])
  assert.deepEqual(answer.refs,['엣지 #3','엣지 #6','엣지 #7','엣지 #9'])
  assert.match(answer.body,/연도 미상 또는 유효하지 않은 연결 1개 제외/)
})

test('inclusive, exclusive and exact year operators differ at the boundary',()=>{
  const rows={gte:[2,3,4],gt:[4],lte:[2,3,6],lt:[6],eq:[2,3]}
  for(const [operator,expected] of Object.entries(rows))assert.deepEqual(
    inquire(citations,'a','incoming',filter('peer',operator)).rowIds,expected,operator)
})

test('year filtering retains operation direction and full incident scope, not edges between peers',()=>{
  assert.deepEqual(inquire(citations,'a','outgoing',filter('peer')).rowIds,[5,10])
  assert.deepEqual(inquire(citations,'a','neighbors',filter('peer')).rowIds,[2,3,4,5,10])
  assert.deepEqual(inquire(citations,'a','neighbors',filter('edge')).rowIds,[3,5,6,7,9,11])
  assert.match(inquire(indexGraph({...citationGraph,directed:false}),'a','incoming',filter('peer')).title,/방향이 없는 데이터/)
  assert.deepEqual(inquire(indexGraph({...citationGraph,directed:false}),'a','neighbors',filter('peer')).rowIds,[2,3,4,5,10])
})

test('missing and malformed years never fall back to dates, weights, focus or other year sources',()=>{
  for(const value of [undefined,null,'',' ','2020-01-01','2020.0','2.02e3',2020.5,NaN,Infinity,true,['2020'],{},999,3000]){
    const graph={directed:true,nodes:[{id:'a',label:'a',attrs:{year:2020}},
      {id:'b',label:'b',attrs:{year:value},year:2020}],edges:[
      {source:'b',target:'a',row:2,year:value,attrs:{year:2020},weight:2020,time:'2020-01-01'},
    ]}
    for(const target of ['peer','edge']){
      const answer=inquire(indexGraph(graph),'a','incoming',filter(target))
      assert.deepEqual(answer.rowIds,[],String(value)+' '+target)
      assert.match(answer.body,/연도 미상 또는 유효하지 않은 연결 1개 제외/)
    }
  }
  for(const value of [2020,'2020',' 2020 ']){
    const graph={directed:true,nodes:[{id:'a',label:'a'},{id:'b',label:'b',attrs:{year:value}}],
      edges:[{source:'a',target:'b',row:2,year:value}]}
    for(const target of ['peer','edge'])assert.deepEqual(inquire(indexGraph(graph),'a','outgoing',filter(target)).rowIds,[2])
  }
})

test('invalid or unsupported fourth arguments fail instead of broadening the query',()=>{
  for(const invalid of [null,false,[],{},'2020',filter('node'),filter('peer','between'),
    filter('peer','toString'),filter('peer','gte','2020'),filter('peer','gte',2020.5),
    filter('peer','gte',3000),{...filter('peer'),extra:true}])assert.throws(
    ()=>inquire(citations,'a','incoming',invalid),/지원하지 않는 연도 조건/)
  for(const op of ['relations','attributes','twohop','unsupported','sql'])assert.throws(
    ()=>inquire(citations,'a',op,filter('peer')),/지원하지 않는 연도 조건/)
  assert.deepEqual(inquire(citations,'a','incoming',undefined),inquire(citations,'a','incoming'))
})

test('edge attrs.year is an exact alias only when canonical year is absent',()=>{
  const nodes=[{id:'a',label:'a'},{id:'b',label:'b'}]
  for(const value of [2020,'2020',' 2020 ']){
    const edge={source:'b',target:'a',row:2,attrs:{year:value}}
    assert.deepEqual(inquire(indexGraph({directed:true,nodes,edges:[edge]}),'a','incoming',filter('edge')).rowIds,[2])
    edge.year=2019
    assert.deepEqual(inquire(indexGraph({directed:true,nodes,edges:[edge]}),'a','incoming',filter('edge')).rowIds,[])
  }
  for(const attrs of [{year:'2020-01-01'},{year:null},{year:2020.5},{Year:2020},
    {publication_year:2020},{date:'2020-01-01'},{time:2020}]){
    const graph={directed:true,nodes,edges:[{source:'b',target:'a',row:2,attrs}]}
    const answer=inquire(indexGraph(graph),'a','incoming',filter('edge'))
    assert.deepEqual(answer.rowIds,[])
    assert.match(answer.body,/연도 미상 또는 유효하지 않은 연결 1개 제외/)
  }
})

test('bounded evidence truncation does not limit year-filtered counts',()=>{
  const graph={directed:true,nodes:[{id:'a',label:'a'},...Array.from({length:30},(_,i)=>({id:String(i),label:'paper '+i,attrs:{year:2020},row:i+3}))],
    edges:Array.from({length:30},(_,i)=>({source:String(i),target:'a',row:i+2}))}
  const answer=inquire(indexGraph(graph),'a','incoming',filter('peer'))
  assert.match(answer.title,/이웃 30개 . 엣지 30개/)
  assert.equal(answer.rowIds.length,16)
  assert.equal(answer.refs.filter(ref=>ref.startsWith('노드 CSV')).length,16)
})

function mixedGraph(directed){
  return {directed,nodes:[
    {id:'a',label:'a',attrs:{year:2017}},
    {id:'b',label:'b',attrs:{year:2020}},
    {id:'c',label:'c',attrs:{year:2021}},
    {id:'d',label:'d',attrs:{year:2010}},
    {id:'e',label:'e',attrs:{}},
    {id:'x',label:'x'},
  ],edges:[
    {source:'b',target:'a',directed:true,year:2020,row:2},
    {source:'a',target:'c',directed:true,attrs:{year:2021},row:3},
    {source:'b',target:'a',directed:false,year:2025,row:4},
    {source:'a',target:'d',directed:false,year:2025,row:5},
    {source:'a',target:'a',directed:false,year:2025,row:6},
    {source:'a',target:'a',directed:true,year:2022,row:7},
    {source:'a',target:'e',row:8},
    {source:'x',target:'b',directed:false,row:9},
  ]}
}

test('mixed edge direction overrides either graph default without inventing orientations',()=>{
  for(const directed of [true,false]){
    const graph=mixedGraph(directed), before=structuredClone(graph), index=indexGraph(graph)
    assert.deepEqual(inquire(index,'a','incoming').rowIds,[2,7])
    const outgoing=inquire(index,'a','outgoing')
    assert.deepEqual(outgoing.rowIds,directed?[3,7,8]:[3,7])
    assert.match(outgoing.title,directed?/이웃 2개 . 엣지 3개/:/이웃 1개 . 엣지 2개/)
    for(const op of ['incoming','outgoing'])assert.ok(inquire(index,'a',op).body.includes(
      '이 노드의 무방향 연결 '+(directed?3:4)+'개는 방향 집계에서 제외했습니다.'))
    assert.deepEqual(inquire(index,'a','neighbors').rowIds,[2,3,4,5,6,7,8])
    assert.deepEqual(inquire(index,'a','relations').rowIds,[2,3,4,5,6,7,8])
    assert.doesNotMatch(inquire(index,'a','neighbors').body,/방향 집계/)
    assert.deepEqual(graph,before)
  }
})

test('mixed direction is resolved before peer and edge year filters, including exact year alias',()=>{
  for(const directed of [true,false]){
    const index=indexGraph(mixedGraph(directed))
    assert.deepEqual(inquire(index,'a','incoming',filter('peer')).rowIds,[2])
    assert.deepEqual(inquire(index,'a','outgoing',filter('peer')).rowIds,[3])
    const answer=inquire(index,'a','outgoing',filter('edge'))
    assert.deepEqual(answer.rowIds,[3,7])
    assert.ok(answer.body.includes('무방향 연결 '+(directed?3:4)+'개'))
    if(directed)assert.match(answer.body,/연도 미상 또는 유효하지 않은 연결 1개 제외/)
    else assert.doesNotMatch(answer.body,/연도 미상/)
    assert.deepEqual(inquire(index,'a','neighbors',filter('edge')).rowIds,[2,3,4,5,6,7])
  }
})

test('entirely undirected edges reject directional queries even with a directed graph default',()=>{
  for(const directed of [true,false]){
    const graph={directed,nodes:[{id:'a',label:'a'},{id:'b',label:'b'}],edges:[
      {source:'a',target:'b',directed:false,row:2},
      {source:'a',target:'a',directed:false,row:3},
    ]}
    const index=indexGraph(graph)
    for(const op of ['incoming','outgoing'])for(const yearFilter of [undefined,filter('peer'),filter('edge')]){
      const answer=inquire(index,'a',op,yearFilter)
      assert.equal(answer.title,'방향이 없는 데이터입니다.')
      assert.match(answer.body,/무방향 연결 2개는 방향 집계에서 제외/)
      assert.deepEqual(answer.refs,[])
      assert.equal(answer.rowIds,undefined)
    }
    assert.deepEqual(inquire(index,'a','neighbors').rowIds,[2,3])
  }
})

test('a focus with only undirected edges in a mixed graph reports zero directional counts',()=>{
  const index=indexGraph(mixedGraph(false))
  for(const op of ['incoming','outgoing']){
    const answer=inquire(index,'x',op)
    assert.match(answer.title,/이웃 0개 . 엣지 0개/)
    assert.match(answer.body,/무방향 연결 1개는 방향 집계에서 제외/)
    assert.deepEqual(answer.rowIds,[])
  }
})

test('nullish direction uses the graph default, never raw CSV attrs direction',()=>{
  for(const directed of [true,false]){
    const index=indexGraph({directed,nodes:[{id:'a',label:'a'},{id:'b',label:'b'}],edges:[
      {source:'a',target:'b',directed:null,attrs:{directed:!directed},row:2},
      {source:'b',target:'a',attrs:{directed:String(!directed)},row:3},
    ]})
    if(directed){
      assert.deepEqual(inquire(index,'a','incoming').rowIds,[3])
      assert.deepEqual(inquire(index,'a','outgoing').rowIds,[2])
      assert.doesNotMatch(inquire(index,'a','outgoing').body,/방향 집계/)
    }else assert.equal(inquire(index,'a','incoming').title,'방향이 없는 데이터입니다.')
  }
  const isolated=indexGraph({directed:true,nodes:[{id:'a',label:'a'}],edges:[]})
  assert.match(inquire(isolated,'a','incoming').title,/이웃 0개 . 엣지 0개/)
})

test('explicit mixed CSV direction mapping feeds inquiry counts and composes with year filtering',()=>{
  const nodeTable=parseCsv('id,label,year\na,a,2017\nb,b,2020\nc,c,2021\ne,e,\nx,x,2023')
  const edgeTable=parseCsv('source,target,mode,year\nb,a,true,2020\na,c,false,2021\nc,a,,2021\na,b,true,2020\nb,a,무방향,2020\na,a,false,2022\na,e,true,\nx,b,false,2025')
  const options={nodeTable,edgeTable,nodeMapping:{id:'id',label:'label'},
    edgeMapping:{source:'source',target:'target',directed:'mode',year:'year'}}
  for(const directed of [true,false]){
    const graph=buildGraph({...options,directed}), index=indexGraph(graph)
    const incoming=inquire(index,'a','incoming',filter('peer'))
    assert.deepEqual(incoming.rowIds,directed?[2,4]:[2])
    assert.ok(incoming.body.includes('무방향 연결 '+(directed?3:4)+'개'))
    const outgoing=inquire(index,'a','outgoing',filter('edge'))
    assert.deepEqual(outgoing.rowIds,[5])
    assert.match(outgoing.body,/연도 미상 또는 유효하지 않은 연결 1개 제외/)
    assert.ok(outgoing.body.includes('무방향 연결 '+(directed?3:4)+'개'))
    assert.deepEqual(inquire(index,'a','neighbors').rowIds,[2,3,4,5,6,7,8])
  }
  const unmapped=buildGraph({...options,directed:false,edgeMapping:{source:'source',target:'target',year:'year'}})
  assert.equal(inquire(indexGraph(unmapped),'a','incoming').title,'방향이 없는 데이터입니다.')
})

test('answers keep only real CSV rows in rowIds, so a replay with rowless edges still saves',()=>{
  const g={name:'G',directed:false,nodes:['a','b','c'].map(id=>({id,label:id,type:'t',attrs:{}})),edges:[{source:'a',target:'b',relation:'r'},{source:'b',target:'c',relation:'r',row:3}]}
  const idx=indexGraph(g)
  const two=inquire(idx,'a','twohop'),near=inquire(idx,'b','neighbors')
  assert.deepEqual(two.rowIds,[3]);assert.deepEqual(two.refs,['엣지 #? → #3'])
  assert.deepEqual(near.rowIds,[3]);assert.deepEqual(near.refs,['엣지 #?','엣지 #3'])
  for(const [op,answer] of [['twohop',two],['neighbors',near]])
    assert.doesNotThrow(()=>createSession(g,{path:['a'],scope:'ego',mode:'force',frozen:false,labels:true,answers:[['a',{q:op,...answer}]]}))
})

test('long labels and attributes are clipped to the replay title and body limits',()=>{
  const g={name:'G',directed:false,nodes:[{id:'a',label:'긴'.repeat(5000),type:'t',attrs:{note:'x'.repeat(16000),more:'y'.repeat(16000)}}],edges:[]}
  const answer=inquire(indexGraph(g),'a','attributes')
  assert.equal(answer.title.length,2048);assert.ok(answer.title.endsWith('…'))
  assert.equal(answer.body.length,16384)
  assert.doesNotThrow(()=>createSession(g,{path:['a'],scope:'ego',mode:'force',frozen:false,labels:true,answers:[['a',{q:'속성',...answer}]]}))
})

test('peer year refs name the row source the same way attribute refs do',()=>{
  const g={directed:false,nodes:[{id:'a',label:'a',attrs:{}},{id:'b',label:'b',attrs:{year:2020},row:4,rowSource:'edges'}],edges:[{source:'a',target:'b',relation:'r',row:2}]}
  assert.deepEqual(inquire(indexGraph(g),'a','neighbors',{target:'peer',operator:'gte',year:2000}).refs,['엣지 #2','엣지 CSV #4'])
})

test('example answers call record numbers converted, and a blank relation never reads as a literal one',()=>{
  const n=[{id:'a',label:'a',type:'t',row:3},{id:'b',label:'b',type:'t',row:4}]
  const g=indexGraph({directed:false,nodes:n,edges:[{source:'a',target:'b',row:2,relation:''},{source:'a',target:'b',row:3,relation:'유형 미지정'}]})
  assert.deepEqual(inquire(g,'a','attributes').refs,['노드 CSV #3'])
  assert.deepEqual(inquire(g,'a','attributes',undefined,true).refs,['노드 변환 레코드 #3'])
  const body=inquire(g,'a','relations').body
  assert.notEqual(BLANK_RELATION,'유형 미지정');assert.ok(body.includes(BLANK_RELATION+' 1건'));assert.match(body,/유형 미지정 1건/)
})
