process.env.RER_SERVER_JOURNEY='1'
import assert from 'node:assert/strict'
import { migrateSprinto } from './helpers/sprinto-journey.mjs'
import { migrateCompAI, migrateCompAIPdfOnly } from './helpers/comp-ai-journey.mjs'
import { readFile } from 'node:fs/promises'
import { runtime } from './helpers/runtime.mjs'
import { fixture,zip,digest } from './fixtures/drata/fixture.mjs'
import { migrateVanta,migrateSecureframe } from './helpers/migrate-journey.mjs'
import { migrateVantaAccess } from './helpers/vanta-access-journey.mjs'
import { reviewVanta } from './helpers/vanta-review.mjs'
import { migrateVantaDocuments } from './helpers/vanta-documents-journey.mjs'
let app,target,passed=0
const scenario=async(name,fn)=>{await fn();passed++;console.log('PASS '+name)}
const post=(app,path,body)=>app.fetch(path,{method:'POST',headers:{origin:app.origin,'content-type':'application/json'},body:JSON.stringify(body)})
async function upload(app,bytes){const form=new FormData();form.set('file',new File([bytes],'audit.zip',{type:'application/zip'}));return app.fetch('/api/import/drata',{method:'POST',headers:{origin:app.origin},body:form})}
const rows=async(app,table)=>(await app.db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).results
const mappings=[{action:'create',name:'Review who has customer access',proof:'Dated access review',group:'Access',cadence:'monthly',covered_from:'2026-09-01',covered_to:'2026-09-30'},{action:'create',name:'Train everyone on security',proof:'Training completion register',group:'People',cadence:'monthly',covered_from:'2026-09-01',covered_to:'2026-09-30'}]
try{
 app=await runtime();await app.signin();let review,bytes,plan,job,receipts
 await scenario('Review a Drata ZIP without writes and refuse unauthorized or malformed input',async()=>{
  // ZIP dry-run counts, digests, missing and unmapped files are truthful and inert
  {
   bytes=await fixture({deflate:true});const response=await upload(app,bytes);assert.equal(response.status,201);const data=await response.json();review=data.review;for(let i=0;i<mappings.length;i++)mappings[i].source_id=data.summary.controls[i].id
   assert.deepEqual(data.summary.counts,{controls:2,evidence:3,available:2,missing:1,unreferenced:3});assert.deepEqual(data.summary.missing,['Evidence/2.pdf']);assert.deepEqual(Object.fromEntries(data.summary.classes.map(c=>[c.id,[c.source,c.admitted,c.unsupported,c.refused]])),{frameworks_controls:[2,2,0,0],test_history:[0,0,0,0],policies:[0,0,0,0],people:[0,0,0,0],vendors:[0,0,0,0],risks:[0,0,0,0],access_reviews:[0,0,0,0],audit_requests:[0,0,0,0],trust_answers:[0,0,0,0],exhibits:[3,2,0,1]});assert.ok(data.summary.classes.filter(c=>!c.source).every(c=>c.absent.length===1&&/Not part of Drata/.test(c.absent[0].what)&&c.absent[0].manual));assert.equal(data.summary.archive_sha256,await digest(bytes));assert.equal(data.summary.evidence.find(e=>e.path==='Evidence/1.txt').sha256,await digest(Buffer.from('Historical access review\n')))
   assert.equal((await rows(app,'receipts')).length,0);assert.equal((await rows(app,'controls')).length,0);assert.equal((await rows(app,'ik_jobs')).length,0)
   const source=await app.fetch('/api/import/'+review.id+'/source');assert.equal(source.status,200);assert.deepEqual(Buffer.from(await source.arrayBuffer()),bytes)
   const manifest=await app.fetch('/api/import/'+review.id+'/manifest');assert.match(manifest.headers.get('content-disposition'),/^attachment/);assert.deepEqual(Buffer.from(await manifest.arrayBuffer()),await readFile(new URL('./fixtures/drata/evidence_manifest.html',import.meta.url)))
  }

  // Import doors require an owner session and same-origin requests
  {
   const api='/api/import',page='/app/import',batch=`${api}/${review.id}`
   const reads=[
    api,page,`${page}/shape`,`${page}/${review.id}`,`${page}/${review.id}/export.csv`,`${api}/records`,batch,
    ...['records','export','source','manifest',`exhibit/${review.id}`].map(action=>`${batch}/${action}`),
   ]
   const actions=[
    'drata','vanta','secureframe','vanta-documents','comp-ai','sprinto',
    ...['mapping','commit','resume','undo'].map(action=>`${review.id}/${action}`),
   ]
   const writes=[api,page].flatMap(root=>actions.map(action=>`${root}/${action}`))
   const doors=[...reads.map(path=>['GET',path]),...writes.map(path=>['POST',path])]

   const memberEmail='member@example.test'
   const invitation=await post(app,'/auth/invite',{email:memberEmail,displayName:'Evidence member',role:'member'})
   assert.equal(invitation.status,202)
   const link=new URL(app.messages.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;','&'),app.origin)
   const session=await app.fetch('/auth/confirm',{method:'POST',headers:{cookie:'',origin:app.origin,'content-type':'application/json'},body:JSON.stringify({token:link.searchParams.get('token')})})
   assert.equal(session.status,303)
   const cookie=session.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
   const memberSession=await app.fetch('/auth/session',{headers:{cookie}})
   assert.equal(memberSession.status,200)
   const {operator}=await memberSession.json()
   assert.equal(operator.email,memberEmail)
   assert.equal(operator.role,'member')

   const cases=[
    ['anonymous',{cookie:''},401],
    ['signed-in member',{cookie},403],
    ['foreign host',{host:'evil.test'},403],
    ['foreign origin',{origin:'https://evil.test'},403],
    ['cross-site request',{'sec-fetch-site':'cross-site'},403],
   ]
   for(const [access,headers,status] of cases)for(const [method,path] of doors){
    const requestHeaders=method==='POST'?{origin:app.origin,...headers}:headers
    assert.equal((await app.fetch(path,{method,headers:requestHeaders})).status,status,`${access}: ${method} ${path}`)
   }
   for(const path of writes)assert.equal((await app.fetch(path,{method:'POST'})).status,403,`missing origin: POST ${path}`)
  }

  // Path traversal, duplicate names, links to external paths and corrupt ZIPs refuse without writes
  {
   const manifest=await readFile(new URL('./fixtures/drata/evidence_manifest.html',import.meta.url)),before=(await rows(app,'import_reviews')).length
   const cases=['../escape','/absolute','C:drive','evidence\\escape','evidence/%2e%2e/escape'].map(path=>zip([['evidence_manifest.html',manifest],[path,'bad']]))
   cases.push(zip([['evidence_manifest.html',manifest],['notes.txt','one'],['NOTES.txt','two']]),Buffer.from('not a ZIP'))
   const corrupt=await fixture();corrupt[35]^=1;cases.push(corrupt)
   for(const bad of cases){const response=await upload(app,bad);assert.equal(response.status,400)}
   assert.equal((await rows(app,'import_reviews')).length,before);assert.equal((await rows(app,'receipts')).length,0)
  }
 })
 await scenario('Approve the exact saved mapping and retain imported receipts as history',async()=>{
  // Owner must review mapping and explicitly approve its exact saved fingerprint
  {
   const path='/api/import/'+review.id
   assert.equal((await post(app,path+'/commit',{approve:'commit',fingerprint:'stale'})).status,409)
   const response=await post(app,path+'/mapping',{mapping:mappings});assert.equal(response.status,200);plan=await response.json();assert.equal(plan.counts.mapped,4);assert.equal(plan.counts.unmapped,0);assert.equal(plan.counts.rejected,1)
   assert.equal((await rows(app,'receipts')).length,0);assert.equal((await rows(app,'ik_jobs')).length,0)
   assert.equal((await post(app,path+'/commit',{fingerprint:plan.review.fingerprint})).status,409)
   assert.equal((await post(app,path+'/commit',{approve:'commit',fingerprint:'0'.repeat(64)})).status,409)
   const html=await(await app.fetch('/app/import/'+review.id)).text();assert.match(html,/name="approve" value="commit" required/)
   const committed=await post(app,path+'/commit',{approve:'commit',fingerprint:plan.review.fingerprint});assert.equal(committed.status,200);job=(await committed.json()).job
   for(let i=0;job.state==='applying'&&i<10;i++){const resumed=await post(app,path+'/resume',{});assert.equal(resumed.status,200);job=(await resumed.json()).job}assert.equal(job.state,'completed')
   assert.equal((await post(app,path+'/mapping',{mapping:mappings})).status,409)
  }

  // Imported receipts retain provenance and verified bytes without passing historical imports
  {
   receipts=await rows(app,'receipts');assert.equal(receipts.length,2)
   for(const r of receipts){assert.equal(r.origin,'imported');assert.equal(r.added_at,review.staged_at);assert.notEqual(r.added_at,'2026-09-30T09:00:00Z');const response=await app.fetch('/api/receipts/'+r.id+'/download');assert.equal(response.status,200);assert.equal(await digest(await response.arrayBuffer()),r.sha256)}
   const desk=await(await app.fetch('/api/desk?date=2026-09-10')).json();assert.ok(desk.requirements.every(r=>!['covered','due soon'].includes(r.gap)))
   assert.equal((await rows(app,'ik_provenance')).length,4);assert.ok((await rows(app,'ik_originals')).length>=2)
   const again=await post(app,'/api/import/'+review.id+'/commit',{approve:'commit',fingerprint:plan.review.fingerprint});assert.equal(again.status,200);assert.equal((await rows(app,'receipts')).length,2)
  }
 })
 await scenario('Preserve originals and audit outcomes through restore and undo',async()=>{
  // PORTABLE-001 / Full owner archive carries import journal and source originals into inert restored history
  {
   const response=await app.fetch('/api/archive/export');assert.equal(response.status,200);const archive=await response.arrayBuffer()
   target=await runtime();await target.signin();const restored=await target.fetch('/api/archive/restore',{method:'POST',headers:{origin:target.origin,'content-type':'application/octet-stream','x-evidence-confirm':'restore', 'x-evidence-erasure-history':'unverified acknowledged'},body:archive});assert.equal(restored.status,200)
   assert.deepEqual(await rows(target,'import_reviews'),await rows(app,'import_reviews'));assert.deepEqual(await rows(target,'ik_provenance'),await rows(app,'ik_provenance'));assert.deepEqual(await rows(target,'import_active'),await rows(app,'import_active'))
   const r=await(await target.mf.getR2Bucket('EXHIBITS')).get(review.object_key);assert.ok(r);assert.equal(await digest(await r.arrayBuffer()),review.archive_sha256)
   assert.equal((await post(target,'/api/import/'+review.id+'/resume',{})).status,403)
  }

  // Undo unlinks only imported additions and retains immutable receipts, bytes and later native proof
  {
   const imported=receipts[0],form=new FormData();form.set('file',new File(['Later owner evidence'],'later.txt'));form.set('source','Current owner review');form.set('covered_from','2026-10-01');form.set('covered_to','2026-10-31')
   const response=await app.fetch('/app/requirements/'+imported.requirement_id+'/uploads',{method:'POST',headers:{origin:app.origin},body:form});assert.equal(response.status,303)
   const later=(await rows(app,'receipts')).find(r=>r.origin==='manually-asserted')
   assert.equal((await post(app,'/api/import/'+review.id+'/undo',{})).status,409)
   let undo=await post(app,'/api/import/'+review.id+'/undo',{approve:'undo'});assert.equal(undo.status,200);let undone=(await undo.json()).job
   for(let i=0;['undoing','rolling_back'].includes(undone.state)&&i<10;i++){undo=await post(app,'/api/import/'+review.id+'/resume',{});assert.equal(undo.status,200);undone=(await undo.json()).job}assert.equal(undone.state,'undone')
   assert.equal((await rows(app,'import_active')).length,0);assert.equal((await rows(app,'import_additions')).length,4);assert.equal((await rows(app,'receipts')).length,3)
   assert.equal((await app.fetch('/api/receipts/'+later.id+'/download')).status,200)
   for(const r of receipts)assert.equal((await app.fetch('/api/receipts/'+r.id+'/download')).status,200)
   const desk=await(await app.fetch('/api/desk?date=2026-10-11')).json();assert.ok(desk.requirements.some(r=>r.id===later.requirement_id&&['covered','due soon'].includes(r.gap)))
   assert.ok((await rows(app,'ik_originals')).length>=2);assert.ok((await rows(app,'import_reviews'))[0].approved_at)
   const exported=await(await app.fetch('/api/import/'+review.id+'/export')).json();assert.equal(exported.review.incumbent,'Drata');assert.deepEqual(exported.records.map(r=>[r.class,r.active]).sort(),[['exhibits',false],['exhibits',false],['frameworks_controls',false],['frameworks_controls',false]]);assert.ok(exported.records.every(r=>r.origin==='imported'))
  }

  // LOG-001 / Uploads, refused and approved commits, undo, evidence replacement and refused owner writes are audited with outcomes; the owner filters and exports the audit, each export is recorded, and a restart and a restore keep it
  {
   assert.equal((await app.fetch('/api/audit',{headers:{cookie:''}})).status,401)
   assert.equal((await app.fetch('/api/audit?from=2026-10-12&to=2026-10-11')).status,400)
   const trail=async query=>(await(await app.fetch('/api/audit'+query)).json()).entries
   const imports=await trail('?action=import.'),seen=imports.map(e=>e.action+' '+e.outcome)
   for(const expected of ['import.staged succeeded','import.staged refused','import.mapping succeeded','import.commit refused','import.commit succeeded','import.undo refused','import.undo succeeded'])assert.ok(seen.includes(expected),expected)
   assert.ok(imports.every(e=>e.actor_kind==='owner'&&e.actor_name==='Evidence owner'&&/^import:/.test(e.subject)))
   assert.ok((await trail('?outcome=refused')).every(e=>e.outcome==='refused'))
   assert.deepEqual(await trail('?action=import.&from=2026-10-12'),[])
   const csv=await app.fetch('/app/audit/export.csv?action=import.');assert.equal(csv.status,200);assert.match(csv.headers.get('content-disposition'),/^attachment; filename="audit-2026-10-11\.csv"/)
   const text=await csv.text();assert.equal(text.trim().split('\r\n').length,imports.length+1);assert.match(text,/"import\.undo","import:[a-f0-9-]+","refused"/)
   const exported=await(await app.fetch('/api/audit/export')).json()
   assert.equal(exported.format,'evidence-audit');assert.deepEqual(exported.entries.filter(e=>e.action==='audit.exported').map(e=>e.detail).sort(),['csv','json'])
   assert.doesNotMatch(JSON.stringify(exported),/token=|Bearer |session=|"cookie"/i)
   assert.ok((await trail('?outcome=refused')).some(e=>e.action==='import.undo'))
   const auditPage=await app.fetch('/app/audit?outcome=refused');assert.equal(auditPage.status,200);assert.match(auditPage.headers.get('content-type'),/text\/html/)
   const later=(await rows(app,'receipts')).find(r=>r.origin==='manually-asserted'),form=new FormData();form.set('file',new File(['Corrected owner evidence'],'corrected.txt'));form.set('source','Corrected review');form.set('covered_from','2026-10-01');form.set('covered_to','2026-10-31');form.set('supersedes',later.id)
   assert.equal((await app.fetch('/app/requirements/'+later.requirement_id+'/uploads',{method:'POST',headers:{origin:app.origin},body:form})).status,303)
   const replacement=(await rows(app,'receipts')).find(r=>r.supersedes===later.id),receipts=await trail('?action=receipt.')
   assert.ok(receipts.some(e=>e.action==='receipt.added'&&e.subject==='receipt:'+later.id))
   assert.ok(receipts.some(e=>e.action==='receipt.superseded'&&e.subject==='receipt:'+replacement.id&&e.detail===`sha256 ${replacement.sha256.slice(0,16)} supersedes receipt:${later.id}`))
   // A refused owner write is recorded with the door it reached, never its body.
   assert.equal((await app.fetch('/api/programs',{method:'POST',headers:{origin:app.origin,'content-type':'application/json'},body:JSON.stringify({framework:'none',note:'synthetic-secret-body'})})).status,400)
   const refused=(await trail('?action=door.refused')).at(0)
   assert.deepEqual([refused.subject,refused.outcome,refused.actor_name],['POST /api/programs','refused','Evidence owner']);assert.match(refused.detail,/^400: Choose a listed framework/);assert.doesNotMatch(JSON.stringify(refused),/synthetic-secret-body/)
   await app.clock('2026-10-11T12:05:00Z')
   assert.deepEqual(await trail('?action=import.'),imports)
   // Restore into an empty installation keeps every entry, attributable and unchanged.
   const all=await trail(''),receiver=await runtime()
   try {
    await receiver.signin()
    const restored=await receiver.fetch('/api/archive/restore',{method:'POST',headers:{origin:receiver.origin,'content-type':'application/octet-stream','x-evidence-confirm':'restore','x-evidence-erasure-history':'unverified acknowledged'},body:Buffer.from(await(await app.fetch('/api/archive/export')).arrayBuffer())})
    assert.equal(restored.status,200,await restored.clone().text())
    const kept=(await(await receiver.fetch('/api/audit')).json()).entries,ids=new Set(kept.map(e=>JSON.stringify(e)))
    for(const entry of all)assert.ok(ids.has(JSON.stringify(entry)),entry.action)
   }finally{await receiver.close()}
  }
 })
 await scenario('A Drata control that duplicates an existing proof requirement is resolved onto it, and the reconciliation shows each class',async()=>{
  const second=await(await upload(app,await fixture())).json(),sid=second.review.id,existing=(await rows(app,'requirements'))[0].id
  const map=second.summary.controls.map((c,i)=>i===0?{source_id:c.id,action:'existing',requirement_id:existing,covered_from:'2026-09-01',covered_to:'2026-09-30'}:{source_id:c.id,action:'skip'})
  const saved=await post(app,'/api/import/'+sid+'/mapping',{mapping:map});assert.equal(saved.status,200);const fingerprint=(await saved.json()).review.fingerprint
  assert.equal((await post(app,'/api/import/'+sid+'/commit',{fingerprint,approve:'commit'})).status,200)
  const view=await(await app.fetch('/api/import/'+sid)).json(),by=Object.fromEntries(view.reconciliation.map(c=>[c.id,c]))
  assert.equal(by.frameworks_controls.source,2);assert.equal(by.exhibits.source,3)
  assert.equal(by.frameworks_controls.mapped_existing,1);assert.equal(by.frameworks_controls.admitted,0);assert.equal(by.frameworks_controls.unsupported,1)
  const exported=await(await app.fetch('/api/import/'+sid+'/export')).json();assert.deepEqual(exported.reconciliation,view.reconciliation)
  assert.match(await(await app.fetch('/app/import/'+sid)).text(),/Reconciliation by record class/)
 })
 await scenario('Comp AI: reviewed automation and PDF-only exports preserve admitted originals and identify gaps',async()=>{
  await migrateCompAI()
  await migrateCompAIPdfOnly()
 })
 await scenario('MIGRATE-001 / Vanta: review API pages, resolve identities, reconcile history and live access, replay, restore and undo', async () => {
  await migrateVanta()
  await migrateVantaAccess()
  await reviewVanta()
 })
 await scenario('MIGRATE-001 / Secureframe: its API-pages export reconciles the same ten classes, names what Secureframe does not export, and undoes without deleting custody',migrateSecureframe)
 await scenario('MIGRATE-001 / Vanta Documents and Sprinto: review original exports, deduplicate uploads and preserve custody', async () => {
  await migrateVantaDocuments(app)
  await migrateSprinto(app)
 })
 console.log(`${passed} import scenarios passed`)
}finally{await app?.close();await target?.close()}
