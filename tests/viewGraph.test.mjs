import test from 'node:test'
import assert from 'node:assert/strict'
import {canShowAll,projectGraph,weightScale} from '../src/viewGraph.js'
import {indexGraph} from '../src/inquiry.js'

const g={nodes:['a','b','c','d'].map(id=>({id,label:id,type:'t'})),edges:[['a','b'],['c','a'],['b','c'],['b','c'],['c','d']].map(([source,target],i)=>({source,target,weight:2,row:i+2}))}
test('ego includes ties among neighbors, parallel ties and orientation, not outsiders',()=>{
  const idx=indexGraph(g),types=new Map([['t','red']]), view=projectGraph(g,idx,types,'a')
  assert.deepEqual(view.links.map(e=>[e.source,e.target]),[['a','b'],['c','a'],['b','c'],['b','c']])
  assert.equal(projectGraph(g,idx,types,null).links.length,5)
  view.nodes[0].x=900;view.links[0].target=view.nodes[1]
  assert.equal(g.nodes[0].x,undefined);assert.equal(g.edges[0].target,'b')
})
test('overview refuses partial whole-graph views above either bound',()=>{
  assert.ok(canShowAll(g))
  assert.ok(!canShowAll({nodes:Array(501),edges:[]}))
  assert.ok(!canShowAll({nodes:[],edges:Array(4001)}))
})
test('expansion keeps root and exposes second-hop edges; relation filter changes display only',()=>{
  const g={nodes:['a','b','c'].map(id=>({id,label:id,type:'t'})),edges:[{source:'a',target:'b',relation:'cites'},{source:'b',target:'c',relation:'writes'}]}
  const idx=indexGraph(g), types=new Map()
  assert.deepEqual(projectGraph(g,idx,types,'a').nodes.map(n=>n.id),['a','b'])
  assert.deepEqual(projectGraph(g,idx,types,'a',['b']).nodes.map(n=>n.id),['a','b','c'])
  assert.equal(projectGraph(g,idx,types,null,[],'writes').links.length,1)
  assert.equal(idx.adjacent.get('b').length,2)
})
test('edge width follows the whole-graph weight range, not the visible subset',()=>{
  const w=(source,target,weight)=>({source,target,weight})
  const g={nodes:['a','b','c','d'].map(id=>({id,label:id,type:'t'})),edges:[w('a','b',1),w('a','c',31),w('c','d',4),{source:'b',target:'d'},w('b','c',0)]}
  const s=weightScale(g),idx=indexGraph(g),types=new Map([['t','red']])
  assert.deepEqual([s.lo,s.hi],[1,31])
  assert.equal(s.width(1),0.7);assert.equal(s.width(31),4.5)
  assert.ok(s.width(4)>s.width(1)&&s.width(4)<s.width(31))
  assert.equal(s.width(undefined),1);assert.equal(s.width(0),0.6)
  const ego=projectGraph(g,idx,types,'d')
  assert.equal(ego.links.find(e=>e.source==='c'&&e.target==='d').value,s.width(4))
  assert.equal(weightScale({nodes:[],edges:[{source:'a',target:'b'}]}),null)
  assert.equal(projectGraph({...g,edges:[{source:'a',target:'b'}]},indexGraph({...g,edges:[{source:'a',target:'b'}]}),types,null).links[0].value,1)
})
test('over the 400-edge cap, every expanded root keeps the edge to each new peer',()=>{
  const ids=['f','r',...Array.from({length:60},(_,i)=>'p'+i),...Array.from({length:60},(_,i)=>'q'+i)]
  const edges=[{source:'f',target:'r'}]
  for(let i=0;i<60;i++)for(let j=i+1;j<60;j++)if(edges.length<500)edges.push({source:'p'+i,target:'p'+j})
  for(let i=0;i<60;i++)edges.push({source:'f',target:'p'+i},{source:'r',target:'q'+i})
  const g={nodes:ids.map(id=>({id,label:id,type:'t'})),edges},idx=indexGraph(g),view=projectGraph(g,idx,new Map(),'f',['r'])
  assert.equal(view.links.length,400)
  for(let i=0;i<60;i++)assert.ok(view.links.some(e=>e.source==='r'&&e.target==='q'+i),'q'+i)
})
test('a self-loop neither lists the root as its own peer nor uses a peer slot',()=>{
  const peers=Array.from({length:80},(_,i)=>'p'+i)
  const g={nodes:['a',...peers].map(id=>({id,label:id,type:'t'})),edges:[{source:'a',target:'a'},...peers.map(p=>({source:'a',target:p}))]}
  assert.equal(projectGraph(g,indexGraph(g),new Map(),'a').nodes.length,81)
})
test('over the cap, parallel edges to one neighbour cannot hide another neighbour of the focus',()=>{
  const g={nodes:['a','b','c'].map(id=>({id,label:id,type:'t'})),edges:[...Array.from({length:400},()=>({source:'a',target:'b'})),{source:'a',target:'c'}]}
  const view=projectGraph(g,indexGraph(g),new Map(),'a')
  assert.equal(view.links.length,400)
  assert.ok(view.links.some(e=>e.target==='c'),'a-c survives')
})

test('a neighbour whose only spoke is cut by the cap leaves the view instead of floating',()=>{
  const roots=Array.from({length:6},(_,i)=>'r'+i),edges=[],ids=[...roots]
  for(const r of roots)for(let i=0;i<80;i++){ids.push(`${r}_${i}`);edges.push({source:r,target:`${r}_${i}`})}
  for(const r of roots.slice(1))edges.push({source:'r0',target:r})
  const g={nodes:ids.map(id=>({id,label:id,type:'t'})),edges},idx=indexGraph(g)
  const v=projectGraph(g,idx,new Map(),'r0',roots.slice(1))
  assert.ok(v.links.length<=400)
  const linked=new Set(v.links.flatMap(l=>[l.source,l.target]))
  assert.ok(v.nodes.every(n=>linked.has(n.id)))
  assert.ok(v.nodes.length>300)
  assert.equal(v.omitted,ids.length-v.nodes.length)
  assert.ok(v.omitted>0)
})

test('neighbours cut by the 80-per-root slice count as omitted',()=>{
  const ids=['r',...Array.from({length:100},(_,i)=>'p'+i)]
  const g={nodes:ids.map(id=>({id,label:id,type:'t'})),edges:ids.slice(1).map(p=>({source:'r',target:p}))}
  const v=projectGraph(g,indexGraph(g),new Map(),'r')
  assert.equal(v.nodes.length,81);assert.equal(v.omitted,20)
})
