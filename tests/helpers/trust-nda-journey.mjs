import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'
import { step } from './step.mjs'

export async function trustNdaJourney(app) {
 const firstAt = '2026-10-30T12:00:00.000Z', secondAt = '2026-10-31T12:00:00.000Z'
 const agreement = 'Use this confidential report only for your review.'
 const revised = 'Use this confidential report only for your review. Delete your copy after review.'
 const identity = {name:'Avery Tester',email:'avery@customer.test',company:'Example Customer'}
 const send = (path, body, headers={}) => app.fetch(path,{method:'POST',headers:{origin:app.origin,'content-type':'application/json',...headers},body:JSON.stringify(body)})
 const owner = async (path,body,status) => {
  const response = await send('/api/trust'+path,body)
  assert.equal(response.status,status,await response.clone().text())
  return response.json()
 }
 const visitor = (path,headers={}) => app.fetch(path,{headers:{cookie:'',...headers}})
 const get = async path => {
  const response = await app.fetch('/api/trust'+path)
  assert.equal(response.status,200,await response.clone().text())
  return response.json()
 }
 const exportPath = '/nda/acceptances/export'
 let report, otherReport, access, otherAccess, request, firstAcceptance, finalExport
 await app.clock(firstAt)
 await app.signin()

 await step('TRUST-002: owner approves exact NDA terms and publishes only an eligible upload', async()=>{
  const created = await app.fetch('/app/controls',{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({name:'Assurance reports',group:'Access',proof:'Finished report',cadence:'daily'})})
  assert.equal(created.status,303,await created.clone().text())
  const uploadPath = new URL(created.headers.get('location'),app.origin).pathname+'/uploads'
  const upload = async sensitivity => {
   const form = new FormData()
   for(const [key,value] of Object.entries({source:'Owner report upload',covered_from:'2026-10-01',covered_to:'2026-10-01',sensitivity}))form.set(key,value)
   form.set('file',new File(['%PDF-1.7 restricted report test bytes'],'assessment.pdf',{type:'application/pdf'}))
   const response=await app.fetch(uploadPath,{method:'POST',headers:{origin:app.origin},body:form})
   assert.equal(response.status,303,await response.clone().text())
   return response.headers.get('location').split('/').at(-1)
  }
  const receipt_id = await upload('standard'), sensitive = await upload('sensitive')
  const draft = await owner('/nda',{body:agreement},201)
  assert.equal(draft.version,1)
  assert.equal(draft.approved_at,null)
  await owner('/reports',{receipt_id,title:'Assurance report'},409)
  assert.equal((await send('/api/trust/nda/1/approve',{reason:'Untrusted origin'},{origin:'https://foreign.test'})).status,403)
  const approved = await owner('/nda/1/approve',{reason:'Owner reviewed the exact terms'},200)
  assert.equal(approved.approved_name,'Evidence owner')
  await owner('/reports',{receipt_id:sensitive,title:'Sensitive proof'},409)
  report = await owner('/reports',{receipt_id,title:'Assurance report'},201)
  otherReport = await owner('/reports',{receipt_id:await upload('standard'),title:'Separate report'},201)
  assert.equal((await visitor('/trust/reports/'+report.id)).status,404)
  await owner('/settings',{postal_address:'80 Test Street',notice_days:30,public_enabled:true},200)
  assert.match(await (await visitor('/trust')).text(),/Request access to Assurance report/)
  assert.match(await (await app.fetch('/app/trust/reports')).text(),/Manage report NDA/)
 })

 await step('TRUST-002: an owner must approve the individual request and the requester must explicitly assent', async()=>{
  const path='/trust/reports/'+report.id
  assert.match(await (await visitor(path)).text(),/Request report access/)
  const response=await app.fetch(path,{method:'POST',headers:{cookie:'',origin:'null','sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(identity)})
  assert.equal(response.status,202,await response.clone().text())
  assert.match(await response.text(),/Report access requested/)
  request=(await get('/reports')).requests[0]
  assert.equal(request.email,identity.email)
  assert.equal(request.approved_at,null)
  assert.equal((await visitor('/trust/report-access/'+request.id+'/download')).status,404)
  assert.equal((await send('/api/trust/report-requests/'+request.id+'/approve',{reason:'No owner'},{cookie:''})).status,401)
  const approval={reason:'Verified the requester address',expires_at:'2026-12-01'}
  await owner('/report-requests/'+request.id+'/approve',approval,400)
  const issued=await owner('/report-requests/'+request.id+'/approve',{...approval,email_verified:'yes'},201)
  access=new URL(issued.url).pathname
  assert.equal(issued.email,identity.email)
  assert.doesNotMatch(JSON.stringify(await get('/reports')),new RegExp(access.split('/').at(-1)))
  const otherIdentity={name:'Morgan Tester',email:'morgan@another.test',company:'Another Customer'}
  assert.equal((await send('/trust/reports/'+otherReport.id,otherIdentity,{cookie:''})).status,202)
  const otherRequest=(await get('/reports')).requests.find(row=>row.report_id===otherReport.id)
  const otherIssued=await owner('/report-requests/'+otherRequest.id+'/approve',{...approval,expires_at:'2026-10-31T12:00:00.000Z',email_verified:'yes'},201)
  otherAccess=new URL(otherIssued.url).pathname
  assert.equal(otherIssued.email,otherIdentity.email)
  const page=await (await visitor(access)).text()
  assert.match(page,/NDA version 1/)
  assert.ok(page.includes(agreement))
  assert.doesNotMatch(page,/Download report/)
  assert.equal((await visitor(access+'/download')).status,403)
  assert.equal((await send(access+'/accept',{version:1},{cookie:''})).status,400)
  assert.equal((await send(access+'/accept',{version:1,assent:'yes'},{cookie:'',origin:'https://foreign.test'})).status,403)
  assert.equal((await send(access+'/accept',{version:1,assent:'yes'},{cookie:'',origin:'null','sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await visitor(access+'/download')).status,403)
  assert.deepEqual((await get(exportPath)).acceptances,[])
  await app.setSettings({AUTH_LOCAL:'false'})
  try {
   assert.equal((await send(access+'/accept',{version:1,assent:'yes'},{cookie:'','cf-connecting-ip':'invalid','x-forwarded-for':'198.51.100.2'})).status,503)
   assert.equal((await visitor(access+'/download')).status,403)
  } finally { await app.setSettings({AUTH_LOCAL:'true'}) }
  const accepted=await app.fetch(access+'/accept',{method:'POST',headers:{cookie:'',origin:'null','sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded','cf-connecting-ip':'203.0.113.7','x-forwarded-for':'198.51.100.2'},body:'version=1&assent=yes'})
  assert.equal(accepted.status,303,await accepted.clone().text())
  assert.equal(accepted.headers.get('location'),access)
  assert.match(await (await visitor(access)).text(),/Download report/)
  const bytes=await visitor(access+'/download')
  assert.equal(bytes.status,200)
  assert.match(bytes.headers.get('content-disposition'),/^attachment;/)
  assert.equal(await bytes.text(),'%PDF-1.7 restricted report test bytes')
  assert.equal((await visitor(otherAccess+'/download')).status,403,'assent is scoped to the approved request')
  assert.equal((await visitor(access+'/download/'+otherReport.id)).status,404)
  assert.doesNotMatch(await (await visitor(otherAccess)).text(),/Avery Tester|Example Customer|Assurance report/)
  firstAcceptance=(await get(exportPath)).acceptances[0]
  assert.deepEqual(firstAcceptance,{request_id:request.id,report_id:report.id,...identity,ip_address:'203.0.113.7',accepted_at:firstAt,version:1,assent:1})
 })

 await step('TRUST-002: superseding terms block downloads and retain each exact version and acceptance', async()=>{
  await app.clock(secondAt)
  assert.equal((await visitor(otherAccess+'/download')).status,404,'the second link expires at its exact deadline')
  const draft=await owner('/nda',{body:revised},201)
  assert.equal(draft.version,2)
  assert.equal((await visitor(access+'/download')).status,200,'draft terms have no effect')
  await owner('/nda/2/approve',{reason:'Replace the report agreement'},200)
  assert.equal((await visitor(access+'/download')).status,403)
  assert.equal((await app.fetch(access+'/download',{method:'HEAD',headers:{cookie:''}})).status,403)
  assert.equal((await send(access+'/accept',{version:1,assent:'yes'},{cookie:''})).status,409)
  assert.equal((await visitor(access+'/download')).status,403)
  assert.ok((await (await visitor(access)).text()).includes(revised))
  assert.equal((await send(access+'/accept',{version:2,assent:'yes'},{cookie:'','cf-connecting-ip':'2001:db8::7'})).status,201)
  assert.equal((await send(access+'/accept',{version:2,assent:'yes'},{cookie:'','cf-connecting-ip':'203.0.113.8'})).status,201)
  assert.equal((await visitor(access+'/download')).status,200)

  finalExport=await get(exportPath)
  assert.deepEqual(finalExport.versions.map(v=>[v.version,v.body]),[[1,agreement],[2,revised]])
  assert.deepEqual(finalExport.acceptances,[firstAcceptance,{...firstAcceptance,version:2,accepted_at:secondAt,ip_address:'2001:db8::7'}])
  assert.equal((await visitor('/api/trust'+exportPath)).status,401)
  const invitation=await send('/auth/invite',{email:'report-admin@customer.test',displayName:'Reports admin',role:'admin'})
  assert.equal(invitation.status,202)
  const invite=new URL(app.messages.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;','&'),app.origin)
  const joined=await send('/auth/confirm',{token:invite.searchParams.get('token')},{cookie:''})
  assert.equal(joined.status,303)
  const cookie=joined.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  assert.equal((await app.fetch('/api/trust'+exportPath,{headers:{cookie}})).status,403)
  assert.equal((await send('/api/trust/nda/2/approve',{reason:'Admin approval'},{cookie})).status,403)
  await assert.rejects(app.db.prepare('DELETE FROM trust_nda_acceptances').run(),/retained_trust_nda_acceptance/)
  await assert.rejects(app.db.prepare('DELETE FROM trust_nda_versions').run(),/retained_trust_nda_version/)
 })

 await step('TRUST-002: custody restore keeps the NDA records and invalidates previously approved links', async()=>{
  const archive=await app.fetch('/api/archive/export')
  assert.equal(archive.status,200,await archive.clone().text())
  const target=await runtime({origin:'https://127.0.0.1:8788',ownerEmail:'restored@owner.test'})
  try {
   await target.clock(secondAt)
   await target.signin()
   const result=await target.fetch('/api/archive/restore',{method:'POST',headers:{origin:target.origin,'content-type':'application/octet-stream','x-evidence-confirm':'restore','x-evidence-erasure-history':'unverified acknowledged'},body:await archive.arrayBuffer()})
   assert.equal(result.status,200,await result.clone().text())
   const restored=await target.fetch('/api/trust'+exportPath)
   assert.equal(restored.status,200)
   assert.deepEqual(await restored.json(),finalExport)
   const reauthorize=await target.fetch('/api/archive/reauthorize',{method:'POST',headers:{origin:target.origin,'content-type':'application/json'},body:JSON.stringify({capability:'shares',subject:'*'})})
   assert.equal(reauthorize.status,200)
   assert.equal((await target.fetch(access+'/download',{headers:{cookie:''}})).status,404)
  } finally { await target.close() }
  const rows=await get('/reports'), upload=rows.reports.find(row=>row.id===report.id)
  const source=await (await app.fetch('/api/receipts/'+upload.receipt_id)).json()
  const person=await send('/api/people',{name:'Report subject',email:'subject@company.test',kind:'employee'})
  assert.equal(person.status,201)
  const result=await send('/api/privacy/classifications',{kind:'person',subject_id:(await person.json()).id,exhibit_id:source.exhibit_id,reason:'Contains personnel records'})
  assert.equal(result.status,201,await result.clone().text())
  assert.equal((await visitor('/trust/reports/'+report.id)).status,404)
  assert.equal((await visitor(access+'/download')).status,404)
  await owner('/reports',{receipt_id:upload.receipt_id,title:'Classified report'},409)
  await owner('/report-requests/'+request.id+'/revoke',{},200)
  assert.equal((await visitor(access+'/download')).status,404)
  assert.deepEqual(await get(exportPath),finalExport)
 })
}
