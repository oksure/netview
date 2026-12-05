import {test} from 'node:test'
import assert from 'node:assert/strict'
import {indexGraph,inquire} from '../src/inquiry.js'
const idx=indexGraph({directed:true,nodes:['a','b','c','x'].map(id=>({id,label:id})),edges:[['a','b'],['a','b'],['b','c'],['a','a']].map(([source,target],i)=>({source,target,relation:'knows',row:i+2}))})
test('counts unique peers and preserves parallel/self edges',()=>{assert.match(inquire(idx,'a','outgoing').title,/이웃 1개 . 엣지 3개/);assert.deepEqual(inquire(idx,'a','incoming').refs,['엣지 #5'])})
test('two-hop shortest path and isolated nodes',()=>{assert.match(inquire(idx,'a','twohop').body,/c/);assert.match(inquire(idx,'x','neighbors').title,/이웃 0개/)})
