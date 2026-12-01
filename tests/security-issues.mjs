import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { runtime } from './helpers/runtime.mjs'
import { decodeArchive, editPortableRow } from './helpers/portable-format.mjs'

const vector = 'https://vector.example.com', token = randomUUID()
const project = { id: '01K0000000000000000PROJECT', name: 'Platform' }
const otherProject = { id: '01K00000000000000000OTHERP', name: 'Operations' }
const security = { id: '01K000000000000000000LABEL', name: 'security' }
const otherLabel = { id: '01K00000000000000000OTHERL', name: 'support' }
const selection = { project_id: project.id, label_id: security.id }
const completed = { id: 'done', name: 'Done', category: 'completed' }
const open = { id: 'todo', name: 'Todo', category: 'unstarted' }
const canceled = { id: 'canceled', name: 'Canceled', category: 'canceled' }
const createdAt = '2026-10-02T10:00:00.000Z', due = '2026-10-09T10:00:00.000Z'
const reopeningRead = '2026-10-23T12:00:00.000Z'
const rows = [
 { identifier: 'SEC-1', title: 'Rotate exposed key', status: completed, completedAt: due },
 { identifier: 'SEC-2', title: 'Restrict admin access', status: completed, completedAt: '2026-10-09T10:00:01.000Z' },
 { identifier: 'SEC-3', title: 'Remove stale grant <script>', status: open, completedAt: null },
 { identifier: 'SEC-4', title: 'Different project', project: otherProject, status: open, completedAt: null },
 { identifier: 'SEC-5', title: 'Different label', labels: [otherLabel], status: open, completedAt: null },
].map((row, index) => ({ id: String(index + 1), project, labels: [security], priority: 'high', version: 1, createdAt, ...row }))
const requests = []
let brokenPage = false, workspaceId = 'workspace'
const outbound = request => {
 const url = new URL(request.url)
 assert.equal(url.origin, vector)
 assert.equal(request.method, 'GET', 'the issue source has no write calls')
 if (request.headers.get('authorization') !== 'Bearer ' + token) return Response.json({}, { status: 401 })
 requests.push(url.pathname + url.search)
 if (url.pathname === '/api/v1/metadata') return Response.json({ workspace: { id: workspaceId, name: 'Northstar' }, projects: [project, otherProject], labels: [security, otherLabel] })
 if (url.pathname === '/api/v1/issues') {
  const query = Object.fromEntries(url.searchParams)
  assert.equal(query.limit, '100')
  assert.ok(query.project && query.label)
  const matching = rows.filter(row => row.project.id === query.project && row.labels.some(label => label.id === query.label))
  const cursor = 'page:2', start = query.cursor ? 2 : 0
  if (start) assert.equal(query.cursor, cursor)
  const issues = matching.slice(start, start + 2).map(({ completedAt: _completedAt, ...summary }) => summary)
  return Response.json({ issues, total: matching.length, nextCursor: brokenPage && start ? cursor : matching.length > start + 2 ? cursor : null })
 }
 const issue = rows.find(row => url.pathname === '/api/v1/issues/' + row.identifier)
 if (issue) return Response.json({ ...issue, description: 'Private tracker body' })
 return Response.json({}, { status: 404 })
}
const app = await runtime({ outbound })
const post = async (path, body, expected = 200) => {
 const response = await app.fetch(path, { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
 assert.equal(response.status, expected, path)
 return response.json()
}
const get = async path => {
 const response = await app.fetch(path)
 assert.equal(response.status, 200, path)
 return response.json()
}
try {
 assert.equal((await app.fetch('/api/security-issues')).status, 401)
 await app.signin()
 assert.match(await (await app.fetch('/app/remediation')).text(), /href="\/app\/security-issues"/)
 const denied = await app.fetch('/api/security-issues', { method: 'POST', headers: { origin: 'https://other.example' } })
 assert.equal(denied.status, 403)
 await app.clock('2026-10-01T00:00:00Z')
 await post('/api/remediation/sla', { category: 'security issue', severity: 'high', days: 7 }, 201)
 await post('/api/remediation/sla', { category: 'security issue', severity: 'critical', days: 2 }, 201)
 await app.clock('2026-10-11T00:00:00Z')
 await post('/api/remediation/sla', { category: 'security issue', severity: 'high', days: 3 }, 201)
 await post('/api/remediation/sla', { category: 'security issue', severity: 'critical', days: 1 }, 201)
 await app.clock('2026-10-20T12:00:00Z')
 const source = await post('/api/security-issues', { api_base: vector, token }, 201)
 const path = '/api/security-issues/' + source.id, page = '/app/security-issues/' + source.id
 const before = await get(path)
 assert.deepEqual(before.choices.projects, [project, otherProject])
 assert.deepEqual(before.choices.labels, [security, otherLabel])
 assert.match(await (await app.fetch(page)).text(), /<select name="project_id".*Platform.*<select name="label_id".*security/s)
 await post(path + '/read', { ...selection, project_id: 'foreign' }, 400)
 assert.deepEqual(await post(path + '/read', selection), { matched: 3 })
 const first = await get(path)
 assert.equal(first.source.project_id, project.id)
 assert.equal(first.source.label_id, security.id)
 assert.ok(requests.some(request => request.includes('cursor=page%3A2')))
 assert.deepEqual(first.issues.map(i => [i.identifier, i.sla_status, i.resolved_at, i.due_at, i.sla_days]), [
  ['SEC-1', 'Resolved within SLA', due, due, 7],
  ['SEC-2', 'SLA missed', rows[1].completedAt, due, 7],
  ['SEC-3', 'Open and overdue', null, due, 7],
 ])
 const revision = first.issues[0].sla_policy_id
 assert.ok(revision)
 for (const i of first.issues) {
  assert.equal(i.sla_policy_id, revision)
  assert.equal(i.source_url, vector + '/app/issues/' + i.identifier)
  assert.equal(i.provenance, 'source-observed')
 }
 const html = await (await app.fetch(page)).text()
 assert.match(html, /Resolved in tracker.*SLA missed.*Open and overdue/s)
 assert.ok(html.includes(vector + '/app/issues/SEC-1'))
 assert.ok(html.includes('Remove stale grant &lt;script&gt;'))
 assert.ok(!JSON.stringify(first).includes('Private tracker body') && !JSON.stringify(first).includes(token))
 console.log('PASS ISSUES-001: the owner selects a Vector project and label and sees source links, on-time and late resolutions, and an overdue open issue')

 workspaceId = 'different-workspace'
 await post(path + '/read', selection, 409)
 assert.deepEqual((await get(path)).issues, first.issues)
 workspaceId = 'workspace'
 await app.setSettings({ CUSTODY_KEYS: JSON.stringify({ k2: randomUUID() }), CUSTODY_CURRENT: 'k2' })
 assert.deepEqual((await get('/api/connections/flows')).custody.sealed_by_key, { session: 1 })
 const rotation = await post('/api/connections/custody/rotate', {})
 assert.equal(rotation.resealed, 1)
 assert.deepEqual(rotation.unrecoverable, [])
 await app.setSettings({ CUSTODY_SESSION_KEY_RETIRED: 'yes' })
 Object.assign(rows[0], { status: canceled, completedAt: null, version: 2 })
 await post(path + '/read', selection)
 const canceledSnapshot = (await get(path)).issues
 assert.equal(canceledSnapshot[0].sla_status, 'Closed without resolution')
 await app.clock(reopeningRead)
 Object.assign(rows[0], { status: open, version: 3 })
 brokenPage = true
 await post(path + '/read', selection, 502)
 assert.deepEqual((await get(path)).issues, canceledSnapshot)
 brokenPage = false
 // Submit the same form the owner uses, including its redirect to the report.
 const refresh = await app.fetch(page + '/read', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(selection) })
 assert.equal(refresh.status, 303)
 assert.equal(refresh.headers.get('location'), page)
 const [reopened] = (await get(path)).issues
 assert.deepEqual([reopened.sla_status, reopened.created_at, reopened.due_at, reopened.sla_policy_id, reopened.resolved_at],
  ['Open and overdue', createdAt, due, revision, null])
 assert.deepEqual(reopened.history, [{ kind: 'resolved in tracker', at: due }, { kind: 'reopen observed', at: reopeningRead }])
 await post(path + '/read', selection)
 assert.deepEqual((await get(path)).issues[0].history, reopened.history)
 Object.assign(rows[2], { priority: 'urgent', version: 2 })
 await post(path + '/read', selection)
 const reprioritized = (await get(path)).issues.find(i => i.identifier === 'SEC-3')
 assert.equal(reprioritized.sla_days, 2)
 assert.deepEqual(reprioritized.history, [{ kind: 'priority changed', at: reopeningRead,
  from: 'high', to: 'critical', previous_due_at: due, due_at: '2026-10-04T10:00:00.000Z' }])
 console.log('PASS ISSUES-001: an incomplete refresh preserves the last read, and reopening preserves the original policy, deadline and prior resolution')

 const exported = await app.fetch('/api/archive/export')
 assert.equal(exported.status, 200)
 const archive = Buffer.from(await exported.arrayBuffer())
 assert.ok(!archive.includes(token))
 const restored = await runtime({ ownerEmail: 'receiver@example.test' })
 try {
  await restored.signin()
  const restoreFrom = body => restored.fetch('/api/archive/restore', { method: 'POST', headers: {
   origin: restored.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged',
  }, body })
  assert.equal((await restored.fetch(path)).status, 404)
  const malformed = await restoreFrom(editPortableRow(archive, 'vector_security_issues', row => { row.history_json = '{}' }))
  assert.equal(malformed.status, 400)
  assert.match(await malformed.text(), /Invalid archived Vector issue history/)
  assert.equal((await restored.fetch(path)).status, 404, 'a refused archive admits no source')
  const restore = await restoreFrom(archive)
  assert.equal(restore.status, 200, await restore.text())
  const snapshot = await (await restored.fetch(path)).json()
  assert.equal(snapshot.source.connected, false)
  assert.deepEqual(snapshot.issues.find(i => i.identifier === 'SEC-1').history, reopened.history)
  const exportedAgain = await restored.fetch('/api/archive/export')
  assert.equal(exportedAgain.status, 200)
  const beforeRows = decodeArchive(archive).allRows
  const afterRows = decodeArchive(Buffer.from(await exportedAgain.arrayBuffer())).allRows
  for (const table of ['vector_issue_sources', 'vector_security_issues']) assert.deepEqual(afterRows[table], beforeRows[table])
 } finally { await restored.close() }
 await post(path + '/disconnect', {})
 await post(path + '/read', selection, 409)
 assert.equal((await get(path)).source.connected, false)
 console.log('PASS PORTABLE-001 / ISSUES-001: custody restore preserves SLA history without restoring Vector read authority')
} finally { await app.close() }
