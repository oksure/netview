export function sampleView(hash,catalog){
  const q=new URLSearchParams(hash.replace(/^#/,''))
  const entry=catalog.find(c=>c.key===q.get('sample'))
  if(!entry)return null
  const id=q.get('node'), node=entry.graph.nodes.find(n=>n.id===id)
  return {key:entry.key,view:{path:node?[node.id]:undefined,scope:q.get('scope')==='ego'?'ego':'all'}}
}
export function sampleLink(location,entry,id,scope){
  if(!entry?.graph.nodes.some(n=>n.id===id))throw Error('공개 예제만 주소로 공유할 수 있습니다.')
  const url=new URL(location.href)
  url.pathname='/';url.search='';url.hash=new URLSearchParams({sample:entry.key,node:id,scope}).toString()
  return url.href
}
