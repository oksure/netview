import test from 'node:test'
import assert from 'node:assert/strict'
import {canShowAll,projectGraph} from '../src/viewGraph.js'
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
