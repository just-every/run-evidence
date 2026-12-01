import assert from 'node:assert/strict'
import { promiseJourney } from './helpers/promise-journey.mjs'
import { runtime } from './helpers/runtime.mjs'
process.env.RER_SERVER_JOURNEY='1'
import { trustRuntime,trustJourney } from './helpers/trust-journey.mjs'

const jsonType = 'application' + '/' + 'json'
async function liveControlStatus(app) {
 const at = time => `2026-10-30T${time}:00.000Z`
 const post = async (path, body, status = 201, extra = {}, target = app) => {
  const response = await target.fetch(path, {method:'POST', headers:{origin:target.origin,'content-type':jsonType,...extra}, body:JSON.stringify(body)})
  assert.equal(response.status, status, path)
  return response.json()
 }
 const path = '/api/trust/control-categories', name = 'Access control', privateName = 'Unpublished encryption checks'
 const testName = 'Internal MFA for the finance directory', resourceName = 'Finance directory north instance'
 const sourceName = 'Private access policy repository', policyTestName = 'Internal policy repository has a branch'
 const hidden = [privateName, testName, resourceName, sourceName, policyTestName, 'finance-directory-north', 'mfa_enforced']
 const visitor = (path, target = app) => target.fetch(path, {headers:{cookie:''}})
 const expectStatus = async (status, last) => {
  const html = await visitor('/trust'), feed = await visitor('/trust/feed')
  assert.equal(html.status, 200)
  assert.equal(feed.status, 200)
  assert.equal(html.headers.get('cache-control'), 'no-store')
  const page = await html.text(), data = await feed.text()
  assert.ok(page.includes(`<h3>${name}</h3><p>${status}</p>`))
  assert.ok(page.includes(last ? `datetime="${last}"` : 'No successful check recorded'))
  assert.deepEqual(JSON.parse(data).control_status, [{name, status, last_successful_check_at:last}])
  for (const value of hidden) assert.ok(!page.includes(value) && !data.includes(value), 'Private control detail leaked')
 }

 await app.clock(at('12:00')); await app.signin()
 assert.equal((await visitor('/trust')).status, 404)
 await post('/api/trust/settings', {postal_address:'50 Test Street, Boston MA 02110',notice_days:30,public_enabled:true}, 200)
 await post(path, {name}, 401, {cookie:''})
 await post(path, {name}, 403, {origin:'https://foreign.test'})
 await post(path, {name,test_ids:[crypto.randomUUID()]}, 400)
 const { token } = await post('/api/api-tokens', {name:'MFA register writer',scopes:['resource-push'],expires_at:'2026-11-01'})
 const put = async (path, body) => {
  const response = await app.fetch(path, {method:'PUT',headers:{cookie:'',authorization:'Bearer '+token,'content-type':jsonType},body:JSON.stringify(body)})
  assert.equal(response.status, 200, path)
 }
 const reportMfa = enabled => put('/v1/resources/trust_mfa_register', {resources:[{uniqueId:'finance-directory-north',displayName:resourceName,attributes:{mfa_enforced:enabled}}]})
 await put('/v1/resource-types/trust_mfa_register', {schema:{fields:{mfa_enforced:'boolean'},required:['mfa_enforced']}})
 await reportMfa(true)
 const mfa = await post('/api/tests', {name:testName,resourceType:'trust_mfa_register',cadence:'hourly',category:'identity',controls:['AC-05'],criteria:JSON.stringify([{attribute:'mfa_enforced',op:'equals',value:true}])})
 const collector = await post('/api/collectors', {label:sourceName,reviewed:'yes'})
 const policy = await post('/api/tests', {name:policyTestName,resourceType:'private.git.repository',cadence:'hourly',category:'code',criteria:JSON.stringify([{attribute:'branches',op:'min',value:1}])})
 const collect = (time, source = collector, label = sourceName) => post(`/collectors/${source.id}/observations`, {revision:'private-git/v1',outcome:'complete',observedAt:at(time),resource:{uniqueId:label,displayName:label,attributes:{branches:1,heads:1,head:'a'.repeat(40),latest_commit_at:at('12:00'),bare:false}}}, 201, {cookie:'',authorization:'Bearer '+source.token})
 const run = test => post(`/api/tests/${test.id}/run`, {}, 200)
 hidden.push(mfa.id, policy.id, collector.id)
 await post(path, {name:privateName,test_ids:[mfa.id]})
 const settings = await app.fetch('/app/trust')
 assert.equal(settings.status, 200)
 assert.ok((await settings.text()).includes(`action="/app/trust/control-categories"`))
 const saved = await app.fetch('/app/trust/control-categories', {method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams([['name',name],['test_ids[]',mfa.id],['test_ids[]',policy.id],['published','on']])})
 assert.equal(saved.status, 303)
 const owner = await (await app.fetch('/api/trust')).json()
 const published = owner.control_status.categories.find(category => category.name === name)
 assert.deepEqual(new Set(published.test_ids), new Set([mfa.id,policy.id]))
 await expectStatus('Under review', null)
 await run(mfa)
 await expectStatus('Under review', null)
 await app.clock(at('12:05')); await collect('12:05')
 await expectStatus('Monitored', at('12:00'))

 await app.clock(at('12:20')); await reportMfa(false)
 await expectStatus('Under review', at('12:00'))
 await app.clock(at('12:30')); await reportMfa(true)
 await expectStatus('Monitored', at('12:05'))
 await app.clock(at('14:00')); await run(mfa); await run(policy)
 await expectStatus('Monitored', at('14:00'))
 // Observations are only 36 minutes old, but the source read is 151 minutes old.
 await app.clock(at('14:36'))
 await expectStatus('Under review', at('14:00'))
 await run(policy)
 await expectStatus('Under review', at('14:00'))
 await collect('14:36')
 await expectStatus('Monitored', at('14:00'))
 await app.clock(at('15:31'))
 await expectStatus('Under review', at('14:00'))
 await run(mfa)
 await expectStatus('Monitored', at('14:36'))

 const exported = await app.fetch('/api/archive/export')
 assert.equal(exported.status, 200)
 const archive = await exported.arrayBuffer()
 const target = await runtime({origin:'http://127.0.0.1:8788',ownerEmail:'second-owner@example.test'})
 try {
  await target.clock(at('15:31')); await target.signin()
  const restored = await target.fetch('/api/archive/restore', {method:'POST',headers:{origin:target.origin,'content-type':'application/octet-stream','x-evidence-confirm':'restore','x-evidence-erasure-history':'unverified acknowledged'},body:archive})
  assert.equal(restored.status, 200, await restored.clone().text())
  assert.deepEqual((await (await target.fetch('/api/trust')).json()).control_status, owner.control_status)
  assert.equal((await visitor('/trust', target)).status, 404)
  await post('/api/archive/reauthorize', {capability:'shares',subject:'*'}, 200, {}, target)
  assert.deepEqual((await (await visitor('/trust/feed', target)).json()).control_status, [{name,status:'Under review',last_successful_check_at:at('14:36')}])
 } finally { await target.close() }

 const excludedName = 'Internal sandbox policy repository'
 hidden.push(excludedName)
 await app.clock(at('15:40'))
 const excludedCollector = await post('/api/collectors', {label:excludedName,reviewed:'yes'})
 await collect('15:40', excludedCollector, excludedName)
 const policyDetail = await (await app.fetch('/api/tests/'+policy.id)).json()
 const excludedResource = policyDetail.latest.find(row => row.display_name === excludedName).resource_id
 hidden.push(excludedCollector.id, excludedResource)
 await expectStatus('Monitored', at('15:31'))

 await app.clock(at('15:41'))
 await post(`/api/connections/${excludedCollector.id}/revoke`, {}, 200)
 await expectStatus('Under review', at('15:31'))
 await post(`/api/tests/${policy.id}/revisions`, {excluded:`${excludedResource} sandbox outside the published control scope`,reason:'Scope to production repositories'}, 200)
 await expectStatus('Under review', at('15:31'))
 await app.clock(at('15:42')); await run(policy)
 await expectStatus('Monitored', at('15:31'))

 await post(path+'/'+published.id, {name,test_ids:published.test_ids,published:false}, 200)
 assert.deepEqual((await (await visitor('/trust/feed')).json()).control_status, [])
 assert.ok(!(await (await visitor('/trust')).text()).includes('Live control status'))
 console.log('PASS TRUST-002: owner-selected status, failure, stale collector and check, recovery, signed-out privacy and custody restore')
}

const live = await runtime()
try { await liveControlStatus(live) } finally { await live.close() }

for(const provider of ['resend','sendgrid']){
 const app=await trustRuntime(provider)
 try { await trustJourney(app) } finally { await app.close() }
}

for(const provider of ['resend','sendgrid']){const app=await trustRuntime(provider);try{await promiseJourney(app)}finally{await app.close()}}
