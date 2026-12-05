const groups = {
  'Space':['Orbit Studio','The Listening Room','East Hall','Echo Gallery'],
  'Artist':['Mira Lee','Theo Park','Noor Kim','Jin Seo','Ari Moon','Eden Yu'],
  'Release':['Glass Hours','Night Assembly','Blue Lines','Soft Signal'],
  'Label':['Noon Records','Paper Tape']
}
const nodes = Object.entries(groups).flatMap(([type,names])=>names.map(label=>({id:label,label,type,attrs:{Type:type}}))).map((n,i)=>({...n,row:i+2}))
const triples=[
  [4,0,'records at'],[5,0,'records at'],[6,0,'records at'],[7,0,'records at'],
  [0,10,'produces'],[0,11,'produces'],[0,14,'partners with'],[0,1,'partners with'],
  [4,10,'performs on'],[5,10,'performs on'],[4,1,'plays at'],[6,11,'performs on'],
  [7,11,'performs on'],[8,12,'performs on'],[9,13,'performs on'],[14,10,'releases'],[15,13,'releases'],
  [6,2,'plays at'],[8,3,'plays at'],[9,1,'plays at'],[15,12,'releases'],[14,11,'releases']
]
export default {name:'Orbit Sessions',directed:true,nodes,edges:triples.map(([a,b,relation],i)=>({source:nodes[a].id,target:nodes[b].id,relation,row:i+2}))}
