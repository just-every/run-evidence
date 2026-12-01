import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export async function accessSamplingJourney(app, call, { input, other, auditorCookie, ownerCookie, owner, browserProof }) {
 const upload = async extra => {
  const form = new FormData()
  for (const [key, value] of Object.entries({ kind:'accounts',source_system:'Accounting',as_of:'2026-10-09',refresh_days:'90',...extra })) form.set(key,value)
  form.set('file',new Blob(['account_id,email,name,status\nu1,reviewed@example.test,Reviewed account,active\n'],{type:'text/csv'}),'accounts.csv')
  const response=await app.fetch('/api/populations',{method:'POST',headers:{origin:app.origin},body:form})
  assert.ok(response.ok,await response.clone().text())
  return response.json()
 }
 const dry=await upload({})
 const uploaded=await upload({confirm:'yes',sha256:dry.sha256})
 const source='list:Accounting'
 const review=async(name,completedAt)=>{
  if(completedAt)await app.clock(completedAt)
  const created=await call('/api/access-reviews',{name,cadence:'one-off',period_from:'2026-10-01',period_to:'2026-10-08',due_date:'2026-10-20',sources:[source],['reviewer_'+source]:owner.id},201)
  const path='/api/access-reviews/'+created.id,{items}=await call(path)
  assert.equal(items.length,1)
  if(completedAt){
   await call('/api/access-reviews/items/'+items[0].id+'/exclude',{reason:'Separately reviewed account'})
   await app.tick()
   assert.equal((await call(path)).review.completed_at,new Date(completedAt).toISOString())
  }
  return created.id
 }
 const before=await review('Completed before period','2026-10-09T23:59:59.999Z')
 const start=await review('Completed at period start','2026-10-10T00:00:00.000Z')
 const middle=await review('Completed during period','2026-10-10T12:00:00.000Z')
 const end=await review('Completed on the final day','2026-10-11T23:55:00.000Z')
 const open=await review('Access review still open')
 assert.equal((await call('/api/access-reviews/'+open)).review.completed_at,null)
 const after=await review('Completed at next UTC midnight','2026-10-12T00:00:00.000Z')
 const engagement=await call('/api/audit-engagements',{...input,name:'Access-review sampling engagement'},201)
 const empty=await call('/api/audit-engagements',{...input,name:'Empty completion period',period_from:'2026-10-08',period_to:'2026-10-08'},201)
 const restricted=await call('/api/audit-engagements',{...input,name:'Restricted sampling',detail_level:'Restricted'},201)
 const ownerBase='/api/audit-engagements/'+engagement.id, auditorBase='/api/auditor/'+engagement.id
 const defaults={control_id:input.control_ids[0],owner_person_id:owner.id,due_date:'2026-10-20',reason:'Share completed review summaries for sampling'}
 const grant={name:'Independent auditor',email:'auditor@example.test',reason:'Period sampling approval',expires_at:'2026-10-20T00:00:00Z'}
 for(const id of [engagement.id,empty.id])await call('/api/audit-engagements/'+id+'/auditors',grant,201)
 const generate=auditorBase+'/access-review-populations', payload={seed:'fieldwork 2026',sample_size:2}
 await call(generate,{},401,'')
 await call(generate,{},404,auditorCookie)
 await call(ownerBase+'/access-review-sampling',defaults,403,auditorCookie)
 await call(ownerBase+'/access-review-sampling',{...defaults,control_id:crypto.randomUUID()},400)
 await call('/api/audit-engagements/'+restricted.id+'/access-review-sampling',defaults,409)
 await call(ownerBase+'/access-review-sampling',defaults)
 await call('/api/audit-engagements/'+empty.id+'/access-review-sampling',defaults)
 const crossOrigin=await app.fetch(generate,{method:'POST',headers:{origin:'https://elsewhere.test',cookie:auditorCookie}})
 assert.equal(crossOrigin.status,403)
 const population=await call(generate,{},201,auditorCookie)
 assert.equal(population.record_count,3)
 assert.deepEqual(population.records.map(r=>r.id),[start,middle,end])
 assert.deepEqual(population.period,{from:'2026-10-10T00:00:00.000Z',to_exclusive:'2026-10-12T00:00:00.000Z'})
 assert.equal(population.retrieved_at,'2026-10-12T00:00:00.000Z')
 assert.equal(population.completeness,'complete')
 assert.deepEqual(population.gaps,[])
 assert.match(population.source,/completion register/)
 assert.match(population.query,/completion time/)
 assert.ok(population.records.every(r=>r.sources.length===1&&r.sources[0].ref===source&&r.sources[0].provenance==='manually-asserted'&&r.sources[0].upload_id===uploaded.id))
 for(const id of [before,open,after])assert.ok(!population.records.some(r=>r.id===id))
 const path=generate+'/'+population.id+'/sample'
 await call(path,{...payload,sample_size:4},400,auditorCookie)
 const [sample,retry]=await Promise.all([call(path,payload,201,auditorCookie),call(path,payload,201,auditorCookie)])
 assert.deepEqual(sample,retry,'simultaneous selection retries return the same requests')
 assert.equal(sample.seed,payload.seed)
 assert.equal(sample.algorithm,'sha256-seed-record-v1')
 const rank=id=>createHash('sha256').update(JSON.stringify([payload.seed,id])).digest('hex')
 const expected=[start,middle,end].sort((a,b)=>rank(a).localeCompare(rank(b))).slice(0,2)
 assert.deepEqual(sample.requests.map(r=>r.review_id),expected)
 assert.equal(new Set(sample.requests.map(r=>r.request_id)).size,2)
 await call(path,{...payload,seed:'another seed'},409,auditorCookie)
 await call(generate+'/'+population.id+'/non-occurrence',{},409,auditorCookie)
 const pack=await call(auditorBase+'/pack',undefined,200,auditorCookie)
 assert.deepEqual(pack,await call(ownerBase+'/pack'))
 assert.deepEqual(pack.access_review_populations,[{...population,selection:sample}])
 assert.equal(pack.requests.length,2)
 for(const sampleRequest of sample.requests){
  const request=await call(auditorBase+'/requests/'+sampleRequest.request_id,undefined,200,auditorCookie)
  assert.equal(request.state,'open')
  assert.equal(request.owner_person_id,owner.id)
  assert.equal(request.control_id,defaults.control_id)
  assert.equal(request.due_date,defaults.due_date)
  assert.ok(request.title.includes(population.records.find(r=>r.id===sampleRequest.review_id).name))
 }
 const regenerated=await call(generate,{},201,auditorCookie)
 const repeat=await call(generate+'/'+regenerated.id+'/sample',payload,201,auditorCookie)
 assert.deepEqual(repeat.requests.map(r=>r.review_id),expected,'same records and seed reproduce the sample')
 const otherBase='/api/auditor/'+other.id
 assert.deepEqual((await call(otherBase+'/pack',undefined,200,auditorCookie)).access_review_populations,[])
 await call(otherBase+'/access-review-populations/'+population.id+'/sample',payload,404,auditorCookie)
 await call(otherBase+'/requests/'+sample.requests[0].request_id,undefined,404,auditorCookie)
 const emptyBase='/api/auditor/'+empty.id, emptyGenerate=emptyBase+'/access-review-populations'
 const incomplete=await call(emptyGenerate,{},201,auditorCookie)
 assert.equal(incomplete.record_count,0)
 assert.equal(incomplete.completeness,'incomplete')
 assert.match(incomplete.gaps.join(' '),/does not establish complete coverage/)
 const refusal=await call(emptyGenerate+'/'+incomplete.id+'/non-occurrence',{},409,auditorCookie)
 assert.match(refusal.error,/Incomplete coverage cannot establish a non-occurrence/)
 await call(emptyGenerate+'/'+incomplete.id+'/sample',{seed:'empty',sample_size:1},409,auditorCookie)
 const emptyPack=await call(emptyBase+'/pack',undefined,200,auditorCookie)
 assert.deepEqual(emptyPack.access_review_populations,[incomplete])
 assert.deepEqual(emptyPack.requests,[])
 if(browserProof){
  await browserProof(app,{cookie:auditorCookie,followLink:false,samplingForms:true,stage:'access-sampling',screens:[['sample','/auditor/'+engagement.id,'Recorded seed'],['incomplete','/auditor/'+empty.id,'does not establish complete coverage']]})
  await browserProof(app,{cookie:ownerCookie,followLink:false,stage:'access-sampling',screens:[['settings','/app/audit-engagements/'+engagement.id+'/access-review-sampling','Save request defaults'],['preview','/app/audit-engagements/'+engagement.id+'/preview','Recorded seed']]})
 }
 return {path:ownerBase+'/pack',pack:await call(ownerBase+'/pack')}
}
