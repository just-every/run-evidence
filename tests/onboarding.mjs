import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { runtime } from './helpers/runtime.mjs'
import { archiveHeaderWithoutTable } from './helpers/portable-format.mjs'
const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('wrangler/package.json'))('esbuild')
const bundled = await build({ entryPoints: ['src/evidence/training/courses.ts'], bundle: true, write: false, format: 'esm', platform: 'neutral' })
const { course } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'))
const app = await runtime()
const get = async (path, expected = 200) => {
 const response = await app.fetch(path)
 assert.equal(response.status, expected, path)
 return path.startsWith('/api/') ? response.json() : response.text()
}
const post = async (path, body, expected = 200) => {
 const response = await app.fetch(path, { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
 const text = await response.text()
 assert.equal(response.status, expected, path + ' ' + text)
 return text ? JSON.parse(text) : null
}
async function publish(title, effective_date = '2026-10-11', material = 'yes') {
 const draft = await post('/api/policies', { title, body: 'Report suspected incidents to the help desk.' }, 201)
 const path = `/api/policies/${draft.policy}/revisions/${draft.revision}`
 const { body_sha256 } = await get(path)
 await post(path + '/decision', { decision: 'approved', body_sha256 })
 await post(path + '/publish', { effective_date, material })
 return draft.policy
}
async function uploadRoster(csv) {
 const upload = async (fields, expected) => {
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) body.set(name, value)
  body.set('file', new Blob([csv], { type: 'text/csv' }), 'roster.csv')
  const response = await app.fetch('/api/populations', { method: 'POST', headers: { origin: app.origin }, body })
  assert.equal(response.status, expected, await response.clone().text())
  return response.json()
 }
 const fields = { kind: 'roster', source_system: 'Northstar HR', as_of: '2026-10-11' }
 const { sha256 } = await upload(fields, 200)
 return (await upload({ ...fields, sha256, confirm: 'yes' }, 201)).id
}
async function invite(person, email) {
 await post(`/api/people/${person}/invite`, {}, 202)
 const mail = app.messages.filter(message => message.to.includes(email)).at(-1)
 const token = new URL(mail.html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;', '&'), app.origin).searchParams.get('token')
 app.setCookie('')
 const response = await app.fetch('/auth/confirm', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
 assert.equal(response.status, 303)
 return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
}
const checklists = async () => (await get('/api/people')).onboarding
const today = '2026-10-12'
try {
 const owner = await app.signin()
 await post('/api/followups/settings', { timezone: 'America/New_York', business_days: ['1', '2', '3', '4', '5'], digest_enabled: 'off' })
 await post('/api/training/courses/security-awareness/adopt', {})
 await post('/api/training/campaigns', { name: 'Employee onboarding', course_id: 'security-awareness', kind: 'onboarding', audience: 'employees', due_days: '14' }, 201)
 await post('/api/training/campaigns', { name: 'Contractor onboarding', course_id: 'security-awareness', kind: 'onboarding', audience: 'contractors', due_days: '14' }, 201)
 await post('/api/training/campaigns', { name: 'Engineering onboarding', course_id: 'security-awareness', kind: 'onboarding', audience: 'engineering' }, 201)
 const required = await publish('Incident reporting')
 const contractor = await publish('Contractor working practices')
 const future = await publish('Future network policy', '2026-10-15')
 const exempt = await publish('Exempt field policy')
 await publish('Owner-only procedure')
 for (const [policy_id, audience] of [[required, 'everyone'], [contractor, 'contractors'], [future, 'employees'], [exempt, 'employees']]) {
  await post('/api/attestations/onboarding', { policy_id, audience })
 }
 assert.match(await get('/app/attestations'), /Policies for day-one onboarding/)
 await app.clock('2026-10-11T13:00:00Z')
 const pat = (await post('/api/people', { kind: 'employee', name: 'Pat Reed', email: 'pat@northstar.test' }, 201)).id
 const lee = (await post('/api/people', { kind: 'contractor', name: 'Lee Park', email: 'lee@northstar.test' }, 201)).id
 await post('/api/attestations/exceptions', { policy_id: exempt, person_id: pat, reason: 'Office workers are out of scope.', expires_at: '2026-11-01' }, 201)
 const upload = await uploadRoster(`email,name,start_date\npat@northstar.test,Pat Reed,${today}\nlee@northstar.test,Lee Park,${today}\n`)
 const [patRow, leeRow] = (await get('/api/populations/' + upload)).rows
 assert.equal(leeRow.match.state, 'proposed')
 await post(`/api/populations/rows/${patRow.id}/match`, { decision: 'approved' })
 const patSession = await invite(pat, 'pat@northstar.test')
 app.setCookie(owner)
 const leeSession = await invite(lee, 'lee@northstar.test')
 app.setCookie(owner)
 for (const scope of [{ scope_kind: 'business' }, ...['personnel', 'connector-data'].map(scope_ref => ({ scope_kind: 'area', scope_ref }))]) {
  await post('/api/roles/grants', { email: 'lee@northstar.test', role: 'compliance_manager', reason: 'Review onboarding access boundaries', ...scope }, 201)
 }
 app.setCookie(leeSession)
 await post(`/api/populations/rows/${leeRow.id}/match`, { decision: 'approved' }, 403)
 await post('/api/attestations/onboarding', { policy_id: required, audience: 'off' }, 403)
 app.setCookie(owner)
 await app.clock('2026-10-12T03:55:00Z')
 await app.tick()
 assert.deepEqual(await checklists(), [])
 app.setCookie(patSession)
 const before = await get('/api/me')
 assert.deepEqual([before.onboarding, before.assignments, before.training], [null, [], []])
 await app.clock('2026-10-12T04:00:00Z')
 await app.tick()
 await app.clock('2026-10-12T04:05:00Z')
 await app.tick()
 app.setCookie(owner)
 const [opened] = await checklists()
 assert.equal((await checklists()).length, 1)
 assert.deepEqual([opened.person_id, opened.start_date, opened.opened_at, opened.upload_id, opened.provenance, opened.completed], [pat, today, '2026-10-12T04:00:00.000Z', upload, 'manually-asserted', 0])
 assert.deepEqual(opened.tasks.map(task => [task.kind, task.title, task.due_date, task.completed_at]), [
  ['policy', 'Incident reporting', '2026-11-11', null],
  ['training', 'Security awareness', '2026-10-26', null],
 ])
 assert.match(await get('/app/people'), /Day-one onboarding · Pat Reed[\s\S]*Manual roster from[\s\S]*0 of 2 tasks complete/)
 const { assignments } = await get('/api/training')
 assert.equal(assignments.filter(a => a.email === 'pat@northstar.test').length, 1)
 const existingTraining = assignments.find(a => a.email === 'lee@northstar.test')
 assert.equal(existingTraining.due_date, '2026-10-25')
 app.setCookie(leeSession)
 assert.equal((await get('/api/me')).onboarding, null)
 await get('/api/me/assignments/' + opened.tasks[0].assignment_id, 404)
 app.setCookie(owner)
 await publish('Incident reporting', today, 'no')
 app.setCookie(patSession)
 const me = await get('/api/me')
 assert.notEqual(me.onboarding.tasks[0].assignment_id, opened.tasks[0].assignment_id)
 assert.equal(me.onboarding.tasks[0].version, 2)
 const [policy, training] = me.onboarding.tasks
 const html = await get('/me')
 assert.match(html, /Day-one onboarding[\s\S]*0 of 2 tasks complete/)
 assert.ok(html.includes(`href="/me/assignments/${policy.assignment_id}"`))
 assert.ok(html.includes(`href="/me/training/${training.course_id}?revision=${training.version}"`))
 const revision = await get('/api/me/assignments/' + policy.assignment_id)
 await post('/api/me/assignments/' + policy.assignment_id + '/acknowledge', { body_sha256: revision.body_sha256 })
 const answers = course(training.course_id, training.version).quiz.map(q => q.answer)
 const attempts = `/api/me/training/${training.course_id}/attempts`
 const failed = await post(attempts, { revision: training.version, answers: answers.map(answer => (answer + 1) % 4) }, 201)
 assert.equal(failed.passed, false)
 assert.equal((await get('/api/me')).onboarding.completed, 1)
 app.setCookie(owner)
 assert.equal((await checklists())[0].completed, 1)
 app.setCookie(patSession)
 const passed = await post(attempts, { revision: training.version, answers }, 201)
 assert.equal(passed.passed, true)
 assert.match(await get('/me'), /2 of 2 tasks complete/)
 app.setCookie(owner)
 const [completed] = await checklists()
 assert.equal(completed.id, opened.id)
 assert.equal(completed.completed, 2)
 assert.deepEqual(completed.tasks.map(t => t.completed_at), ['2026-10-12T04:05:00.000Z', '2026-10-12T04:05:00.000Z'])
 assert.equal(completed.tasks[1].score, 100)
 assert.match(await get('/app/people'), /2 of 2 tasks complete/)
 console.log('PASS LIFECYCLE-001: confirmed hire receives applicable tasks once at local day one; owner and hire see the exact acknowledgment and passing result')
 const lateAt = '2026-10-13T14:00:00Z'
 await app.clock(lateAt)
 const missedPath = `/api/populations/rows/${leeRow.id}/open-onboarding`
 await post(missedPath, {}, 409)
 await post(`/api/populations/rows/${leeRow.id}/match`, { decision: 'approved' })
 await app.tick()
 assert.deepEqual(await checklists(), [completed])
 assert.match(await get('/app/populations/' + upload), /Open missed onboarding checklist/)
 app.setCookie(leeSession)
 await post(missedPath, {}, 403)
 assert.equal((await get('/api/me')).onboarding, null)
 app.setCookie(owner)
 assert.equal((await app.fetch(missedPath, { method: 'POST', headers: { origin: 'https://unrelated.test' } })).status, 403)
 const response = await app.fetch(missedPath.replace('/api/', '/app/'), { method: 'POST', headers: { origin: app.origin } })
 assert.equal(response.status, 303)
 const late = (await checklists()).find(checklist => checklist.person_id === lee)
 assert.equal(response.headers.get('location'), '/app/people#onboarding-' + late.id)
 assert.deepEqual([late.start_date, late.opened_at, late.upload_id, late.completed], [today, new Date(lateAt).toISOString(), upload, 0])
 assert.deepEqual(late.tasks.map(task => [task.kind, task.title, task.due_date]), [
  ['policy', 'Contractor working practices', '2026-11-11'],
  ['policy', 'Incident reporting', '2026-11-11'],
  ['training', 'Security awareness', '2026-10-26'],
 ])
 assert.equal(late.tasks[2].assignment_id, existingTraining.id)
 await post(missedPath, {}, 409)
 await app.clock('2026-10-13T14:05:00Z')
 await app.tick()
 assert.deepEqual((await checklists()).find(checklist => checklist.person_id === lee), late)
 assert.doesNotMatch(await get('/app/populations/' + upload), /Open missed onboarding checklist/)
 app.setCookie(leeSession)
 assert.deepEqual((await get('/api/me')).onboarding.tasks, late.tasks)
 app.setCookie(owner)
 console.log('PASS LIFECYCLE-001: the owner can open a missed checklist once after approving a late roster match')
 const archive = await app.fetch('/api/archive/export')
 assert.equal(archive.status, 200)
 const archiveBytes = await archive.arrayBuffer()
 const destination = await runtime()
 try {
  await destination.signin()
  assert.deepEqual((await (await destination.fetch('/api/people')).json()).onboarding, [])
  assert.equal((await destination.fetch('/api/me', { headers: { cookie: patSession } })).status, 401)
  const restore = body => destination.fetch('/api/archive/restore', { method: 'POST', headers: { origin: destination.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged' }, body })
  const incomplete = await restore(archiveHeaderWithoutTable(archiveBytes, 'onboarding_tasks'))
  assert.equal(incomplete.status, 400)
  assert.match(await incomplete.text(), /incomplete portable archive registry/)
  const restored = await restore(archiveBytes)
  assert.equal(restored.status, 200, await restored.clone().text())
  const people = await destination.fetch('/api/people')
  assert.equal(people.status, 200)
  assert.deepEqual((await people.json()).onboarding, await checklists())
 } finally { await destination.close() }
 console.log('PASS PORTABLE-001: the checklist, original roster attribution and linked evidence survive restore')
} finally { await app.close() }
