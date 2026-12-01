import assert from 'node:assert/strict'

export async function questionnaireAssignmentJourney(app, post, get, program, reviewer) {
 const form=new FormData()
 for(const [key,value] of Object.entries({name:'Assigned buyer questionnaire',program_id:program.id,id_column:'id',question_column:'question',section_column:'section',format_column:'format',answer_column:'answer'}))form.set(key,value)
 form.set('file',new File(['id,section,question,format,answer\nA1,Facilities,Describe office entry safeguards,text,\nA2,Operations,Describe overnight backup storage,text,\n'],'assigned.csv',{type:'text/csv'}))
 const upload=await app.fetch('/api/questionnaires',{method:'POST',headers:{origin:app.origin},body:form})
 assert.equal(upload.status,201)
 const q=await upload.json(),path='/api/questionnaires/'+q.id,ownerPage='/app/questionnaires/'+q.id
 const draft=await post(path+'/drafts',{}),draftPath=path+'/drafts/'+draft.id

 async function invite(name,email) {
  const person=await post('/api/people',{name,email,kind:'employee'})
  await post('/api/people/'+person.id+'/invite',{},202)
  const message=app.messages.filter(m=>m.to?.includes(email)).at(-1)
  const token=new URL(message.html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;','&'),app.origin).searchParams.get('token')
  const confirmation=await app.fetch('/auth/confirm',{method:'POST',headers:{cookie:'',origin:app.origin,'content-type':'application/json'},body:JSON.stringify({token})})
  assert.equal(confirmation.status,303)
  return {...person,cookie:confirmation.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')}
 }
 const facilities=await invite('Facilities teammate','facilities@northstar.test')
 const operations=await invite('Operations teammate','operations@northstar.test')
 const member=(person,route,body,origin=app.origin)=>app.fetch(route,body===undefined?{headers:{cookie:person.cookie}}:{
  method:'POST',headers:{cookie:person.cookie,origin,'content-type':'application/json'},body:JSON.stringify(body)
 })

 assert.match(await (await app.fetch(ownerPage)).text(),/Assign question/)
 await post(path+'/assignments',{question_id:'unknown',person_id:facilities.id,due_date:'2026-11-03'},409)
 await post(path+'/assignments',{question_id:'A1',person_id:facilities.id,due_date:'2026-02-30'},400)
 const assigned=await app.fetch(ownerPage+'/assignments',{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({question_id:'A1',person_id:facilities.id,due_date:'2026-11-02'})})
 assert.equal(assigned.status,303)
 assert.equal(assigned.headers.get('location'),ownerPage+'#questionnaire-assignments')
 const [first]=(await get(path)).assignments
 const initial=await post(path+'/assignments',{question_id:'A2',person_id:facilities.id,due_date:'2026-11-05'})
 const second=await post(path+'/assignments',{assignment_id:initial.id,question_id:'A2',person_id:operations.id,due_date:'2026-11-05'})
 const memberPath=id=>'/api/me/questionnaire-assignments/'+id
 assert.equal((await member(facilities,memberPath(initial.id))).status,404,'reassignment closes the previous teammate link')
 await post(path+'/assignments',{question_id:'A1',person_id:operations.id,due_date:'2026-11-05'},409)
 for(const [person,own,other] of [[facilities,first,second],[operations,second,first]]) {
  const mine=await (await member(person,'/api/me')).json()
  assert.deepEqual(mine.questionnaire_assignments.map(a=>[a.id,a.status]),[[own.id,'pending']])
  assert.equal((await member(person,memberPath(other.id))).status,404)
  assert.equal((await member(person,memberPath(other.id),{response:'Unassigned submission'})).status,404)
  assert.equal((await member(person,path)).status,403)
 }
 assert.equal((await app.fetch(memberPath(first.id),{headers:{cookie:''}})).status,401)
 await app.clock('2026-11-03T00:00:00Z')
 const memberPage=await (await member(facilities,'/me')).text()
 assert.match(memberPage,/office entry safeguards/)
 assert.match(memberPage,/overdue/)
 assert.doesNotMatch(memberPage,/overnight backup storage/)
 assert.match(await (await app.fetch(ownerPage)).text(),/Facilities teammate · 0 of 1 submitted · 1 overdue/)
 const firstPage=memberPath(first.id).replace('/api','')
 assert.match(await (await member(facilities,firstPage)).text(),/Submit for review/)

 const response='Office entry safeguards include a staffed reception desk.'
 assert.equal((await member(facilities,memberPath(first.id),{response},'https://foreign.test')).status,403)
 const submitted=await app.fetch(firstPage,{method:'POST',headers:{cookie:facilities.cookie,origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({response})})
 assert.equal(submitted.status,303)
 assert.equal((await member(facilities,memberPath(first.id),{response:'Replace my answer'})).status,409)
 assert.match(await (await app.fetch(ownerPage)).text(),/Facilities teammate · 1 of 1 submitted · 0 overdue/)
 const reviewPage=await (await app.fetch(ownerPage+'/drafts/'+draft.id+'?question=A1')).text()
 assert.ok(reviewPage.includes(response))
 assert.ok(reviewPage.includes('name="assignment_id" value="'+first.id+'"'))
 assert.match(reviewPage,/Cite response and retain revised draft/)
 assert.equal((await get(draftPath)).snapshot.answers[0].state,'flagged')
 const checklist=(await get('/api/programs/'+program.id)).readiness.checklist.find(a=>a.area==='Questionnaire assignments')
 assert.deepEqual([checklist.ready,checklist.total],[1,2])
 assert.deepEqual(checklist.records.map(a=>[a.id,a.href]),[[first.id,ownerPage+'#assignment-'+first.id],[second.id,ownerPage+'#assignment-'+second.id]])

 const recipient='buyer@customer.test',approve={snapshot_hash:draft.snapshot_hash,reviewer_person_id:reviewer.id,recipient,expires_on:'2027-01-01',reason:'Reviewed exact cited text and explicit gaps'}
 const exports=['export','citations'].map(route=>'/'+route+'?recipient='+recipient)
 assert.equal((await member(facilities,draftPath+'/approve',approve)).status,403)
 for(const suffix of exports)assert.equal((await app.fetch(draftPath+suffix)).status,409)
 await post(draftPath+'/approve',approve,200)
 for(const suffix of exports){
  const output=await app.fetch(draftPath+suffix)
  assert.equal(output.status,200)
  assert.ok(!(await output.text()).includes(response),'an approved flagged revision contains no teammate text')
 }
 const policy=await post('/api/policies',{title:'Office entry policy',body:response})
 const revisionPath=`/api/policies/${policy.policy}/revisions/${policy.revision}`
 const {body_sha256}=await get(revisionPath)
 await post(revisionPath+'/decision',{decision:'approved',body_sha256},200)
 const source=await post('/api/questionnaires/sources',{kind:'policy',source_id:policy.revision,quote:response})
 const unrelated=await post('/api/questionnaires/sources',{kind:'policy',source_id:policy.revision,quote:'a staffed reception desk'})
 const edit={snapshot_hash:draft.snapshot_hash,question_id:'A1',assignment_id:first.id,source_id:source.id}
 await post(draftPath+'/edit',{...edit,source_id:unrelated.id},400)
 await post(draftPath+'/edit',{...edit,question_id:'A2'},404)
 const saved=await app.fetch(ownerPage+'/drafts/'+draft.id+'/edit',{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(edit)})
 assert.equal(saved.status,303,await saved.clone().text())
 const citedPath=saved.headers.get('location').replace('/app/','/api/')
 const {draft:cited,snapshot}=await get(citedPath)
 assert.equal(snapshot.answers.find(a=>a.id==='A1').answer,response)
 await post(draftPath+'/edit',edit,409)
 for(const suffix of exports){
  assert.equal((await app.fetch(draftPath+suffix)).status,409,'an intervening draft supersedes the earlier approval')
  assert.equal((await app.fetch(citedPath+suffix)).status,409,'citations alone do not authorize an export')
 }
 await post(citedPath+'/approve',approve,409)
 await post(citedPath+'/approve',{...approve,snapshot_hash:cited.snapshot_hash},200)
 for(const suffix of exports){
  assert.equal((await app.fetch(citedPath+suffix.replace(recipient,'other@customer.test'))).status,409)
  const output=await app.fetch(citedPath+suffix)
  assert.equal(output.status,200)
  assert.ok((await output.text()).includes(response))
 }
 console.log('ANSWER-003 assignment isolation, overdue work and exact cited approval verified')
 return path
}
