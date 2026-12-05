import assert from 'node:assert/strict'
import test from 'node:test'
import {sampleLink,sampleView} from '../src/share.js'
const entry={key:'demo',graph:{nodes:[{id:'a & #1'}]}}
test('sample deep link roundtrips an exact id and strips unrelated search params',()=>{
  const url=new URL(sampleLink({href:'https://example.invalid/?anything=private#old'},entry,'a & #1','ego'))
  assert.equal(url.search,'')
  assert.deepEqual(sampleView(url.hash,[entry]),{key:'demo',view:{path:['a & #1'],scope:'ego'}})
})
test('unknown dataset and foreign node cannot be shared',()=>{
  assert.equal(sampleView('#sample=local&node=X',[entry]),null)
  assert.equal(sampleView('#sample=demo&node=X',[entry]).view.path,undefined)
  assert.throws(()=>sampleLink({href:'https://example.invalid'},null,'private','all'))
})
