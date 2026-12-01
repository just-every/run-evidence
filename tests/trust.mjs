import assert from 'node:assert/strict'
import { socReport } from './helpers/pdf-fixture.mjs'
import { decodeArchive } from './helpers/portable-format.mjs'
import { runtime } from './helpers/runtime.mjs'
import { promiseJourney } from './helpers/promise-journey.mjs'
process.env.RER_SERVER_JOURNEY='1'
import { trustRuntime,trustJourney } from './helpers/trust-journey.mjs'
await restrictedReports()

for(const provider of ['resend','sendgrid']){
 const app=await trustRuntime(provider)
 try { await trustJourney(app) } finally { await app.close() }
}

for(const provider of ['resend','sendgrid']){const app=await trustRuntime(provider);try{await promiseJourney(app)}finally{await app.close()}}

async function restrictedReports() {
 const app=await runtime()
 const owner=(path,body,expected=200)=>post('/api/trust'+path,body,expected)
 const visitor=(path,body,expected=201)=>post(path,body,expected,{cookie:''})
 const signedOut=path=>app.fetch(path,{headers:{cookie:''}})
 const reportPath='/api/trust/reports'
 const ownerRequests='/reports/requests/'
 const title='SOC 2 Type II · 2026 report'
 const approval={reason:'Reviewed the vendor diligence request',expires_at:'2026-10-12T12:00:00.000Z'}
 const original=socReport(),replacement=socReport('replacement opinion')
 async function post(path,body,expected,headers={}) {
  const response=await app.fetch(path,{method:'POST',headers:{origin:app.origin,'content-type':'application/json',...headers},body:JSON.stringify(body)})
  assert.equal(response.status,expected,path.replace(/[a-f0-9]{64}/g,'[private link]'))
  return response.json()
 }
 async function upload(requirement,bytes,filename,supersedes) {
  const form=new FormData()
  for(const [k,v] of Object.entries({source:'Independent CPA report',covered_from:'2026-01-01',covered_to:'2026-03-31'}))form.set(k,v)
  form.set('file',new File([bytes],filename,{type:'application/pdf'}))
  if(supersedes)form.set('supersedes',supersedes)
  const response=await app.fetch('/app/requirements/'+requirement+'/uploads',{method:'POST',headers:{origin:app.origin},body:form})
  assert.equal(response.status,303)
  return (await app.fetch(response.headers.get('location').replace('/app/','/api/'))).json()
 }
 const download=(path,request_code)=>app.fetch(path,{method:'POST',headers:{cookie:'',origin:'null','sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(request_code?{request_code}:{})})
 try {
  const control={name:'Signed SOC 2 report',group:'Access',proof:'Auditor-issued PDF',cadence:'annual'}
  await app.signin()
  await owner('/settings',{postal_address:'80 Test Street',notice_days:30,public_enabled:true})
  const program=await post('/api/programs',{framework:'soc2',name:'SOC 2',legal_entity:'Assurance Example Inc.',report_type:'Type II',audit_from:'2026-01-01',audit_to:'2026-12-31'},201)
  const created=await app.fetch('/app/controls',{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(control)})
  assert.equal(created.status,303)
  const requirement=created.headers.get('location').split('/').at(-1)
  const receipt=await upload(requirement,original,'internal-original.pdf')
  const misleading=await upload(requirement,Buffer.from('not a PDF'),'misleading.pdf')
  await owner('/reports',{title,receipt_id:misleading.id},409)
  assert.match(await (await app.fetch('/app/trust')).text(),/href="\/app\/trust\/reports"/)
  const publisher=await app.fetch('/app/trust/reports')
  assert.match(await publisher.text(),/Exact PDF receipt/)
  const publish=await app.fetch('/app/trust/reports',{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({title,receipt_id:receipt.id})})
  assert.equal(publish.status,303)
  const [listing]=(await (await app.fetch(reportPath)).json()).listings
  assert.equal(listing.receipt_id,receipt.id)
  assert.equal(listing.sha256,receipt.sha256)
  const requestPath='/trust/reports/'+listing.id+'/request'
  const publicPage=await (await signedOut('/trust')).text()
  assert.ok(publicPage.includes(title)&&publicPage.includes(requestPath))
  assert.ok(!publicPage.includes(receipt.id)&&!publicPage.includes(receipt.filename)&&!publicPage.includes(receipt.sha256))
  assert.deepEqual((await (await signedOut('/trust/feed')).json()).reports,[{id:listing.id,title}])
  assert.equal((await signedOut('/app/receipts/'+receipt.id+'/download')).status,401)
  assert.equal((await signedOut('/trust/reports/'+listing.id+'/download')).status,404)
  assert.match(await (await signedOut(requestPath)).text(),/Work email/)

  const prospect={email:'reviewer@buyer.test',company:'Buyer Ltd',reason:'Supplier diligence'}
  const requested=await app.fetch(requestPath,{method:'POST',headers:{cookie:'',origin:'null','sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(prospect)})
  assert.equal(requested.status,200)
  const requestCode=(await requested.text()).match(/readonly value="([a-f0-9]{64})"/)?.[1]
  assert.ok(requestCode)
  await post(requestPath,prospect,403,{origin:'null',cookie:''})
  await post(requestPath,prospect,403,{origin:'null',cookie:'','sec-fetch-site':'same-site'})
  const unrelated=await visitor(requestPath,{...prospect,email:'other@different.test',company:'Different Company'})
  const overview=await (await app.fetch(reportPath)).json()
  const approved=overview.requests.find(r=>r.email===prospect.email)
  assert.equal(approved.report_id,listing.id)
  assert.ok(!JSON.stringify(overview).includes(requestCode))
  const approvePath=ownerRequests+approved.id+'/approve'
  const readChecklist=async()=> (await (await app.fetch('/api/programs/'+program.id)).json()).readiness.checklist.find(a=>a.area==='Trust center')
  const initial=await readChecklist()
  assert.deepEqual(initial.records.map(r=>r.state).sort(),['Awaiting review','Awaiting review','Published'])
  assert.deepEqual([initial.ready,initial.total],[1,3])
  await post('/api/trust'+approvePath,approval,401,{cookie:''})
  await post('/api/trust'+approvePath,approval,403,{origin:'https://foreign.test'})
  await owner(approvePath,{...approval,expires_at:'2026-10-10'},400)
  await owner('/settings',{postal_address:'80 Test Street',notice_days:30,public_enabled:false})
  await owner(approvePath,approval,409)
  assert.equal((await signedOut(requestPath)).status,404)
  await owner('/settings',{postal_address:'80 Test Street',notice_days:30,public_enabled:true})
  await owner(ownerRequests+unrelated.id+'/deny',{reason:'Address was unrelated to the review'})
  await owner(ownerRequests+unrelated.id+'/approve',approval,409)
  const issue=await app.fetch('/app/trust'+approvePath,{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(approval)})
  assert.equal(issue.status,200)
  const issuedHtml=await issue.text()
  assert.match(issuedHtml,/reviewer@buyer\.test/)
  const link=issuedHtml.match(/href="([^"]+\/download\/[a-f0-9]{64})"/)?.[1]
  assert.ok(link)
  const path=new URL(link).pathname
  await owner(approvePath,approval,409)
  const downloadPage=await signedOut(path)
  assert.equal(downloadPage.headers.get('content-type'),'text/html; charset=utf-8')
  assert.match(await downloadPage.text(),/Private request code/)
  assert.equal((await download(path)).status,404,'link alone cannot download')
  assert.equal((await download(path,unrelated.request_code)).status,404,'another prospect cannot redeem this link')
  const reviewed=await readChecklist()
  assert.deepEqual([reviewed.ready,reviewed.total],[3,3])
  assert.deepEqual(reviewed.records.map(r=>r.state).sort(),['Published','Reviewed · approved','Reviewed · denied'])
  assert.ok(!JSON.stringify(reviewed).includes(prospect.email))
  const drilldown=reviewed.records.find(r=>r.id===approved.id).href
  assert.ok((await (await app.fetch(drilldown.split('#')[0])).text()).includes('id="'+drilldown.split('#')[1]+'"'))

  const newer=await upload(requirement,replacement,'later-report.pdf',receipt.id)
  const another=await owner('/reports',{title:'Later SOC 2 report',receipt_id:newer.id},201)
  assert.equal((await download(path.replace(listing.id,another.id),requestCode)).status,404,'the link cannot name a different report')
  const file=await download(path,requestCode)
  assert.equal(file.status,200)
  assert.equal(file.headers.get('content-type'),'application/pdf')
  assert.equal(file.headers.get('cache-control'),'no-store')
  assert.match(file.headers.get('content-disposition'),/^attachment;/)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),original,'download is the exact original, even after supersession')
  const expiration=await visitor(requestPath,{...prospect,email:'expiry@buyer.test'})
  const bucket=await app.mf.getR2Bucket('EXHIBITS')
  await bucket.put(receipt.object_key,replacement)
  await owner(ownerRequests+expiration.id+'/approve',approval,409)
  await bucket.put(receipt.object_key,original)
  const expiring=await owner(ownerRequests+expiration.id+'/approve',approval,201)
  assert.ok(!(await (await app.fetch(reportPath)).text()).includes(link))
  assert.ok(!(await (await signedOut('/trust/feed')).text()).includes(prospect.email))

  // Archive both a revoked and an active decision. History stays exact and
  // neither installation-local credential participates in the transfer.
  await Promise.all([owner(ownerRequests+approved.id+'/revoke',{}),owner(ownerRequests+approved.id+'/revoke',{})])
  assert.equal((await signedOut(path)).status,404)
  assert.equal((await download(path,requestCode)).status,404)
  const expiryPath=new URL(expiring.url).pathname
  assert.equal((await download(expiryPath,expiration.request_code)).status,200)
  const exported=await app.fetch('/api/archive/export')
  assert.equal(exported.status,200)
  const archive=await exported.arrayBuffer()
  assert.ok(!Buffer.from(archive).includes('trust_report_credentials'))
  assert.ok(!Buffer.from(archive).includes(requestCode))
  const target=await runtime({origin:'https://127.0.0.1:8788',ownerEmail:'restore@owner.test'})
  try {
   await target.signin()
   const restored=await target.fetch('/api/archive/restore',{method:'POST',headers:{origin:target.origin,'content-type':'application/octet-stream','x-evidence-confirm':'restore','x-evidence-erasure-history':'unverified acknowledged'},body:archive})
   assert.equal(restored.status,200)
   const retained=await (await target.fetch(reportPath)).json()
   assert.ok(retained.listings.some(r=>r.id===listing.id&&r.sha256===receipt.sha256))
   assert.ok(retained.requests.some(r=>r.id===approved.id&&r.decision==='approved'&&r.revoked_at&&r.revoked_by))
   assert.ok(retained.requests.some(r=>r.id===unrelated.id&&r.decision==='denied'&&!r.revoked_at))
   assert.ok(retained.requests.some(r=>r.id===expiration.id&&r.decision==='approved'&&!r.revoked_at&&!r.revoked_by&&!r.has_local_grant))
   assert.match(await (await target.fetch('/app/trust/reports')).text(),/link inactive after restore/)
   const reexported=await target.fetch('/api/archive/export')
   assert.equal(reexported.status,200)
   const before=decodeArchive(Buffer.from(archive)).allRows
   const after=decodeArchive(Buffer.from(await reexported.arrayBuffer())).allRows
   for(const table of ['trust_reports','trust_report_requests','trust_report_decisions'])assert.deepEqual(after[table],before[table],table)
   assert.equal((await target.fetch('/trust',{headers:{cookie:''}})).status,404)
   const reauthorized=await target.fetch('/api/archive/reauthorize',{method:'POST',headers:{origin:target.origin,'content-type':'application/json'},body:JSON.stringify({capability:'shares',subject:'*'})})
   assert.equal(reauthorized.status,200)
   assert.equal((await target.fetch(requestPath,{headers:{cookie:''}})).status,200)
   assert.equal((await target.fetch(path,{headers:{cookie:''}})).status,404,'reauthorization never restores old links')
   assert.equal((await target.fetch(expiryPath,{headers:{cookie:''}})).status,404,'previously active link stays inactive')
  } finally { await target.close() }

  await app.clock(approval.expires_at)
  assert.equal((await download(expiryPath,expiration.request_code)).status,404,'exact expiry is final')
  const audit=await app.db.prepare("SELECT outcome,revision FROM product_audit WHERE action='trust.report-download' AND actor_id=? ORDER BY rowid").bind(approved.id).all()
  assert.deepEqual(audit.results.map(r=>r.outcome),['refused','refused','succeeded','refused'])
  assert.ok(audit.results.every(r=>r.revision===receipt.sha256))
  const revocations=await app.db.prepare("SELECT revision FROM product_audit WHERE action='trust.report-revoked' AND subject=?").bind(approved.id).all()
  assert.deepEqual(revocations.results,[{revision:receipt.sha256}])
  console.log('PASS TRUST-001: report listing, specific prospect approval, exact PDF download, scope, denial, revocation, expiry and inactive custody restore')
 } finally { await app.close() }
}
