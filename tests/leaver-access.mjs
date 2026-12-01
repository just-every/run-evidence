import assert from 'node:assert/strict'
import { runtime } from './helpers/runtime.mjs'

process.env.RER_SERVER_JOURNEY = '1'
const app = await runtime()
const write = { origin: app.origin, 'content-type': 'application/json' }
async function post(path, body, status = 201) {
 const response = await app.fetch(path, { method: 'POST', headers: write, body: JSON.stringify(body) })
 assert.equal(response.status, status, await response.clone().text())
 return response.json()
}
async function get(path, target = app) {
 const response = await target.fetch(path)
 assert.equal(response.status, 200, await response.clone().text())
 return response.json()
}
const header = 'account_id,name,email,status\r\n'
const account = 'U1,Jo Rivera,jo@northstar.test,active\r\n'
async function upload(source, filename, asOf, csv) {
 const submit = async (confirm, sha256) => {
  const form = new FormData()
  for (const [k, v] of Object.entries({ kind: 'accounts', source_system: source, as_of: asOf, confirm, sha256 })) form.append(k, v)
  form.append('file', new Blob([csv], { type: 'text/csv' }), filename)
  const response = await app.fetch('/api/populations', { method: 'POST', headers: { origin: app.origin }, body: form })
  assert.equal(response.status, confirm === 'yes' ? 201 : 200, await response.clone().text())
  return response.json()
 }
 const preview = await submit('', '')
 return submit('yes', preview.sha256)
}
try {
 const cookie = await app.signin()
 const leaver = await post('/api/people', { name: 'Jo Rivera', email: 'jo@northstar.test', kind: 'employee' })
 const colleague = await post('/api/people', { name: 'Nia Tran', email: 'nia@northstar.test', kind: 'employee' })
 const checklistPath = `/people/${leaver.id}/leaver-checklist`
 const checklist = () => get('/api' + checklistPath)
 assert.equal((await app.fetch('/api' + checklistPath)).status, 404)
 const otherAccounts = 'U2,Jo Rivera,jo@northstar.test,active\r\nU3,Jo Rivera,jo@northstar.test,active\r\n'
 const first = await upload('Figma', 'figma-before.csv', '2026-10-11', header + account + otherAccounts)
 const firstRows = (await get('/api/populations/' + first.id)).rows
 for (const row of firstRows.filter(row => row.row_key !== 'u3')) {
  await post('/api/populations/rows/' + row.id + '/match', { decision: 'approved' }, 200)
 }
 const second = await upload('Linear', 'linear-before.csv', '2026-10-11', header + account)
 const linearAccount = (await get('/api/populations/' + second.id)).rows[0]
 await post('/api/populations/rows/' + linearAccount.id + '/match', { decision: 'approved' }, 200)

 await app.clock('2026-10-12T08:00:00Z')
 const fresh = await upload('Figma', 'figma-departure.csv', '2026-10-12', header + account + otherAccounts)
 const freshRows = (await get('/api/populations/' + fresh.id)).rows
 await post('/api/populations/rows/' + freshRows.find(row => row.row_key === 'u2').id + '/match', { decision: 'rejected' }, 200)
 await app.clock('2026-10-12T08:30:00Z')
 await upload('Figma', 'figma-backdated.csv', '2026-10-10', header)
 await upload('Figma', 'figma-future.csv', '2026-10-13', header)

 await app.clock('2026-10-12T09:00:00Z')
 const departPath = `/app/people/${leaver.id}/depart`
 const form = { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: 'reason=Contract+ended' }
 assert.equal((await app.fetch(departPath, { ...form, headers: { ...form.headers, origin: 'https://foreign.example.test' } })).status, 403)
 const departed = await app.fetch(departPath, form)
 assert.equal(departed.status, 303)
 const people = await app.fetch(departed.headers.get('location'))
 assert.equal(people.status, 200)
 assert.ok((await people.text()).includes(`href="/app${checklistPath}">Leaver access checklist</a>`))
 const initial = (await checklist()).items
 assert.deepEqual(initial.map(item => [item.app, item.account_key, item.state, item.owner, item.due_date, item.proof.id]), [
  ['Figma', 'u1', 'open', 'Evidence owner', '2026-10-12', fresh.id],
  ['Linear', 'u1', 'open', 'Evidence owner', '2026-10-12', second.id],
 ])
 assert.equal((await app.fetch(departPath, form)).status, 409)
 assert.equal((await app.fetch('/api' + checklistPath, { headers: { cookie: '' } })).status, 401)

 await app.clock('2026-10-12T11:00:00Z')
 await upload('Figma', 'figma-outdated.csv', '2026-10-11', header)
 await upload('Another app', 'different-app.csv', '2026-10-12', header)
 assert.equal((await checklist()).items[0].proof.id, fresh.id)
 const active = await upload('Figma', 'figma-still-active.csv', '2026-10-12', header + account)
 assert.deepEqual((await checklist()).items.map(item => [item.state, item.proof.id, item.proof.result]), [
  ['open', active.id, 'still-listed'], ['open', second.id, 'matched-at-departure'],
 ])

 await app.clock('2026-10-13T09:00:00Z')
 const removed = await upload('Figma', 'figma-removed.csv', '2026-10-13', header)
 await upload('Linear', 'linear-unknown.csv', '2026-10-13', header + account.replace('active', ''))
 let current = await checklist()
 assert.deepEqual(current.items.map(item => [item.state, item.proof.result]), [['closed', 'removed'], ['open', 'still-listed']])
 assert.deepEqual(current.items[0].history.map(p => [p.id, p.result, p.provenance]), [
  [removed.id, 'removed', 'manually-asserted'],
  [active.id, 'still-listed', 'manually-asserted'],
  [fresh.id, 'matched-at-departure', 'manually-asserted'],
 ])
 const page = await app.fetch('/app' + checklistPath)
 assert.equal(page.status, 200)
 const html = await page.text()
 for (const proof of [removed, active, fresh]) assert.ok(html.includes(`href="/app/populations/${proof.id}"`))
 assert.match(html, /Evidence owner/)
 assert.match(html, /Oct 12, 2026/)
 assert.match(html, /Manual · true as of/)
 assert.match(html, /List history/)
 assert.equal(await (await app.fetch(`/app/populations/${removed.id}/file`)).text(), header)

 await app.clock('2026-10-14T09:00:00Z')
 await upload('Linear', 'linear-inactive.csv', '2026-10-14', header + account.replace('active', 'suspended'))
 const omitted = await upload('Figma', 'figma-omitted.csv', '2026-10-14', header)
 const reappeared = await upload('Figma', 'figma-reappeared.csv', '2026-10-14', header + account)
 current = await checklist()
 assert.deepEqual(current.items.map(item => [item.state, item.proof.result]), [['open', 'still-listed'], ['closed', 'inactive']])
 assert.deepEqual(current.items[0].history.slice(0, 3).map(proof => proof.id), [reappeared.id, omitted.id, removed.id])
 await post(`/api/people/${colleague.id}/depart`, {}, 200)
 assert.deepEqual((await get(`/api/people/${colleague.id}/leaver-checklist`)).items, [])

 const email = 'manager@northstar.test'
 await post('/api/roles/invitations', { email, display_name: 'Personnel manager' }, 202)
 const link = new URL(app.messages.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;', '&'), app.origin)
 const confirmed = await app.fetch('/auth/confirm', { method: 'POST', headers: { ...write, cookie: '' }, body: JSON.stringify({ token: link.searchParams.get('token') }) })
 assert.equal(confirmed.status, 303)
 for (const scope of [{ scope_kind: 'business' }, { scope_kind: 'area', scope_ref: 'personnel' }]) {
  await post('/api/roles/grants', { email, role: 'compliance_manager', reason: 'Manages personnel', ...scope })
 }
 const manager = { cookie: confirmed.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') }
 const delegatedPeople = await app.fetch('/app/people', { headers: manager })
 assert.equal(delegatedPeople.status, 200)
 assert.ok(!(await delegatedPeople.text()).includes(checklistPath))
 for (const prefix of ['/app', '/api']) assert.equal((await app.fetch(prefix + checklistPath, { headers: manager })).status, 403)
 console.log('PASS LIFECYCLE-001: People departures open matched manual app checks, and fresh lists establish removal with retained evidence')

 const exported = await app.fetch('/api/archive/export', { headers: { cookie } })
 assert.equal(exported.status, 200)
 const archive = await exported.arrayBuffer()
 const destination = await runtime({ ownerEmail: 'other-company@example.test' })
 try {
  await destination.signin()
  assert.equal((await destination.fetch('/api' + checklistPath)).status, 404)
  assert.equal((await destination.fetch('/api' + checklistPath, { headers: { cookie } })).status, 401)
  const restored = await destination.fetch('/api/archive/restore', {
   method: 'POST', body: archive,
   headers: { origin: destination.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged' },
  })
  assert.equal(restored.status, 200, await restored.clone().text())
  assert.deepEqual(await get('/api' + checklistPath, destination), current)
  assert.equal(await (await destination.fetch(`/app/populations/${removed.id}/file`)).text(), header)
 } finally { await destination.close() }
 console.log('PASS LIFECYCLE-001: custody restore retains the checklist, manual readbacks and original proof')
} finally { await app.close() }
