import assert from 'node:assert/strict'
import { orchardFiles, orchardZip } from '../fixtures/vanta/mid-size.mjs'
import { zip, digest } from '../fixtures/drata/fixture.mjs'
import { runtime } from './runtime.mjs'

const counts = { person: [86, 85, 1], user: [72, 72, 0], control: [15, 15, 0], deactivated_control: [2, 2, 0], mapping: [1, 1, 0], document: [8, 8, 0], upload: [9, 7, 2], link: [1, 0, 1], subscriber: [12, 12, 0] }
const samples = [
 ['p-083', 'vanta/people/page-3.json', 'person'],
 ['c-001', 'vanta/controls/page-1.json', 'control'],
 ['c-016', 'vanta/controls/deactivated/page-1.json', 'deactivated_control'],
 ['d-001/f-001', 'vanta/documents/d-001/uploads/page-1.json', 'upload'],
 ['orchard/s-001', 'vanta/trust-centers/orchard/subscribers/page-1.json', 'subscriber'],
]

async function request(app, path, init, status = 200) {
 const response = await app.fetch(path, init)
 const body = await response.json()
 assert.equal(response.status, status, body.error ?? path)
 return body
}
export const get = (app, path, headers) => request(app, path, { headers })
export const post = (app, path, data, status) => request(app, path, {
 method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(data),
}, status)
export const upload = (app, bytes, status = 201) => {
 const form = new FormData()
 form.set('file', new File([bytes], 'lattice-orchard.zip', { type: 'application/zip' }))
 return request(app, '/api/import/vanta', { method: 'POST', headers: { origin: app.origin }, body: form }, status)
}
export async function finish(app, path, job, target) {
 for (let i = 0; job.state !== target && i < 100; i++) {
  assert.ok(['queued', 'applying', 'undoing', 'rolling_back'].includes(job.state), job.state)
  const next = (await post(app, path + '/resume', {})).job
  assert.notEqual(next.fence, job.fence, 'durable job made progress')
  job = next
 }
 assert.equal(job.state, target)
 return job
}

export async function vantaRehearsal(app, note = () => {}) {
 const before = await get(app, '/api/trust/subscribers/export')
 const originalDesk = await get(app, '/api/desk?date=2026-12-02')
 const bytes = orchardZip(), started = performance.now()
 const { review, summary } = await upload(app, bytes), path = '/api/import/' + review.id
 const preview = await get(app, path)
 assert.equal(preview.reconciliation.reduce((n, group) => n + group.source, 0), 206)
 assert.equal(preview.access.filter(r => r.decision.state === 'member').length, 70)
 assert.equal(preview.access.filter(r => r.decision.state === 'subscribed').length, 11)
 assert.ok(preview.access.find(r => r.source_id === 'u-007' && r.decision.state === 'history-only'))
 assert.ok(preview.access.find(r => r.source_id === 'orchard/s-010' && r.decision.state === 'history-only'))
 assert.deepEqual(await get(app, '/api/trust/subscribers/export'), before)
 assert.equal((await get(app, path + '/records')).records.length, 0)
 assert.equal(summary.bytes.admitted, [...orchardFiles()].filter(([path]) => path.includes('/files/')).reduce((n, [, body]) => n + Buffer.byteLength(body), 0))
 const identity = preview.identity_groups.map(group => ({ group: group.key, decision: 'same' }))
 assert.equal(identity.length, 1)
 const mapping = await post(app, path + '/mapping', { mapping: { identity } })
 const approvedIdentities = await get(app, path)
 assert.equal(approvedIdentities.access.filter(r => r.decision.state === 'member').length, 71)
 assert.deepEqual(await get(app, '/api/trust/subscribers/export'), before)
 note('preview and saved plan', performance.now() - started)
 const approval = { approve: 'commit', fingerprint: mapping.review.fingerprint }
 const job = await finish(app, path, (await post(app, path + '/commit', approval)).job, 'completed')
 note('admission complete', performance.now() - started)
 const done = await get(app, path), { records } = await get(app, path + '/records'), { issues } = await get(app, path + '/issues')
 assert.ok(done.reconciliation.every(group => group.reconciled && group.active === group.admitted && group.unsupported + group.refused === group.issues.length))
 assert.ok(records.every(record => record.origin === 'imported' && !record.verified && record.active))
 const byType = Object.fromEntries(Object.entries(counts).map(([type]) => [
  type, [
   summary.classes.reduce((n, group) => n + (group.types[type] ?? 0), 0),
   records.filter(r => r.type === type).length,
   issues.filter(r => r.type === type).length,
  ],
 ]))
 assert.deepEqual(byType, counts)
 assert.deepEqual(issues.map(r => [r.type, r.id]).sort(), [
  ['link', 'd-001/l-001'], ['person', issues.find(r => r.type === 'person').id], ['upload', 'd-001/f-deleted'], ['upload', 'd-008/f-008'],
 ])
 assert.match(issues.find(r => r.type === 'person').reason, /Duplicate source id p-005/)
 assert.match(issues.find(r => r.id === 'd-008/f-008').reason, /file bytes are not in the ZIP/)
 assert.equal(done.access.filter(r => r.active_member).length, 71)
 assert.equal(done.access.filter(r => r.active_categories > 0).length, 11)
 const subscriptions = await get(app, '/api/trust/subscribers/export')
 assert.equal(subscriptions.subscribers.length - before.subscribers.length, 11)
 assert.equal(subscriptions.subscriptions.filter(s => s.state === 'active').length, 17)
 assert.equal(subscriptions.history.filter(s => s.source === 'vanta-import').length, 17)
 const people = (await get(app, '/api/people')).people
 assert.equal(people.length, 71)
 assert.deepEqual(await get(app, '/api/desk?date=2026-12-02'), originalDesk)
 assert.equal(people.find(p => p.email === 'orchard-2@example.com').name, '許 曉晴')
 const files = orchardFiles()
 for (const [id, pathName, type] of samples) {
  const raw = JSON.parse(files.get(pathName)).results.data.find(row => row.id === id.split('/').at(-1))
  const record = records.find(row => row.type === type && row.source_id === id)
  const { document_id, trustCenter, ...fields } = record.fields
  assert.deepEqual(type === 'person' ? fields.source_record : fields, raw, id)
  const html = await (await app.fetch('/app/import/' + review.id + '?class=' + record.class)).text()
  assert.ok(html.includes('<code>' + id + '</code>') && html.includes('Source fields'), id)
  assert.equal((await app.fetch(path + '/records', { headers: { cookie: '' } })).status, 401)
  if (type === 'upload') {
   const file = await app.fetch(path + '/exhibit/' + record.id)
   assert.equal(file.status, 200)
   assert.equal(decodeURIComponent(file.headers.get('content-disposition').split("filename*=UTF-8''").at(-1)), record.file.name)
   const original = Buffer.from(files.get(record.file.path))
   assert.equal(record.file.sha256, await digest(original))
   assert.deepEqual(Buffer.from(await file.arrayBuffer()), original)
   assert.equal((await app.fetch(path + '/exhibit/' + record.id, { headers: { cookie: '' } })).status, 401)
  }
 }
 const again = performance.now()
 assert.equal((await upload(app, bytes)).review.id, review.id)
 assert.deepEqual((await post(app, path + '/commit', approval)).job, job)
 assert.deepEqual((await get(app, path + '/records')).records, records)
 assert.deepEqual(await get(app, '/api/trust/subscribers/export'), subscriptions)
 assert.deepEqual((await get(app, '/api/people')).people, people)
 note('replay complete', performance.now() - again)
 return { review, done, byType, issues, samples: samples.map(([id]) => id) }
}

export async function migrateVantaAccess() {
 const app = await runtime()
 try {
  await app.signin()
  const before = app.messages.length
  await post(app, '/api/trust/settings', { postal_address: 'Lattice Orchard, Example City', notice_days: '30', public_enabled: 'on' })
  const incomplete = orchardFiles()
  incomplete.delete('vanta/people/page-2.json')
  assert.match((await upload(app, zip([...incomplete]), 400)).error, /incomplete or inconsistent Vanta pagination/)
  const unsupported = JSON.stringify({ results: {
   data: Array.from({ length: 51 }, (_, i) => ({ id: 'unknown-' + i })),
   pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: 'first', endCursor: 'last' },
  } })
  const unknown = await upload(app, zip([['vanta/unsupported/page-1.json', unsupported]]))
  assert.equal(unknown.summary.classes.find(c => c.id === 'exhibits').unsupported, 51)
  assert.equal((await get(app, '/api/import/' + unknown.review.id + '/issues')).issues.length, 51)
  assert.equal((await app.fetch('/api/import/' + unknown.review.id + '/issues', { headers: { cookie: '' } })).status, 401)
  const { review } = await vantaRehearsal(app)
  const customer = await app.fetch('/trust', { headers: { cookie: '' } })
  assert.equal(customer.status, 200)
  assert.doesNotMatch(await customer.text(), /customer-1@example.com|Décisions de révision|Quarterly accès review/)
  assert.equal(app.messages.length, before)
  const email = 'orchard-2@example.com'
  await post(app, '/auth/magic-link', { email, returnTo: '/me' }, 202)
  assert.equal(app.messages.length, before + 1, 'only member-requested sign-in uses the local sink')
  const link = new URL(app.messages.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;', '&'), app.origin)
  const signIn = await app.fetch('/auth/confirm', { method: 'POST', headers: { cookie: '', origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ token: link.searchParams.get('token') }) })
  assert.equal(signIn.status, 303)
  const cookie = signIn.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const member = await get(app, '/api/me', { cookie })
  assert.deepEqual(member.person, { name: '許 曉晴', email })
  assert.deepEqual(member.assignments, [])
  assert.equal((await app.fetch('/api/import/' + review.id, { headers: { cookie } })).status, 403)
  const path = '/api/import/' + review.id
  await finish(app, path, (await post(app, path + '/undo', { approve: 'undo' })).job, 'undone')
  const undone = await get(app, path)
  assert.ok(undone.access.every(row => !row.active_member && !row.active_categories))
  assert.ok(undone.reconciliation.every(group => group.active === 0 && group.reconciled))
  assert.equal((await app.fetch('/api/me', { headers: { cookie } })).status, 401)
  assert.equal((await app.fetch(path + '/source')).status, 200)
  assert.equal(app.messages.length, before + 1)
 } finally { await app.close() }
}
