import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { zip } from '../fixtures/drata/fixture.mjs'
import { orchardFiles } from '../fixtures/vanta/mid-size.mjs'
import { runtime } from './runtime.mjs'
import { get, post, upload, finish } from './vanta-access-journey.mjs'

const original = orchardFiles()
const sample = dir => JSON.parse(original.get('vanta/' + dir + '/page-1.json')).results.data[0]
const center = 'trust-centers/orchard/subscribers'
const person = sample('people'), user = sample('users'), subscriber = sample(center), control = sample('controls')
const page = (data, info = {}) => JSON.stringify({ results: { data, pageInfo: {
 hasPreviousPage: false, hasNextPage: false, startCursor: null, endCursor: null, ...info,
} } })
const bundle = dirs => zip(Object.entries(dirs).map(([dir, data]) => ['vanta/' + dir + '/page-1.json', page(data)]))
const save = (app, path, identity = []) => post(app, path + '/mapping', { mapping: { identity } })
async function admit(app, path, identity) {
 const { review } = await save(app, path, identity)
 return finish(app, path, (await post(app, path + '/commit', { approve: 'commit', fingerprint: review.fingerprint })).job, 'completed')
}
async function preview(app, dirs) {
 const { review } = await upload(app, bundle(dirs))
 return get(app, '/api/import/' + review.id)
}
async function assertRefusedBeforeCustody(app, bytes, reason) {
 const before = (await get(app, '/api/import')).imports.length
 assert.match((await upload(app, bytes, 400)).error, reason)
 assert.equal((await get(app, '/api/import')).imports.length, before)
}

export async function reviewVanta(check = async (_label, run) => run()) {
 const app = await runtime({ origin: 'https://127.0.0.1:8787' })
 try {
  await app.signin()
  await check('missing opening page', () => assertRefusedBeforeCustody(app,
   zip([['vanta/users/page-1.json', page([user], { hasPreviousPage: true })]]), /pagination/))
  for (const location of ['API page', 'export metadata']) await check('credential in ' + location, async () => {
   const marker = { password: 'fixture-only' }
   const document = JSON.parse(page([user]))
   const meta = { exported_at: '2026-11-30T00:00:00Z' }
   Object.assign(location === 'API page' ? document : meta, marker)
   await assertRefusedBeforeCustody(app, zip([['vanta/users/page-1.json', JSON.stringify(document)], ['export-info.json', JSON.stringify(meta)]]), /credential/i)
  })
  await check('blank control ID beside a valid row', async () => {
   const { review, summary } = await preview(app, { controls: [{ ...control, id: '' }, control] })
   const group = summary.classes.find(g => g.id === 'frameworks_controls')
   assert.deepEqual([group.source, group.admitted, group.refused], [2, 1, 1])
   const path = '/api/import/' + review.id
   await admit(app, path)
   assert.deepEqual((await get(app, path + '/records')).records.map(r => r.source_id), [control.id])
  })
  for (const valid of [false, true]) await check(valid ? 'mapping to deactivated control' : 'mapping to refused control', async () => {
   const { summary } = await preview(app, {
    [valid ? 'controls/deactivated' : 'controls']: [valid ? { ...control, frameworks: [], deactivationReason: 'Retired' } : { ...control, name: null }],
    documents: [sample('documents')], 'documents/d-001/controls': [control],
   })
   const mappingIssues = summary.classes.find(g => g.id === 'frameworks_controls').issues.filter(i => i.type === 'mapping')
   assert.equal(mappingIssues.length, valid ? 0 : 1)
  })
  const former = { ...person, employment: { ...person.employment, status: 'FORMER' } }
  for (const [label, dirs] of [
   ['mismatched personnel user ID', { people: [{ ...person, userId: 'another-account' }], users: [user] }],
   ['duplicate former personnel row', { people: [person, former], users: [user] }],
   ['duplicate inactive user row', { users: [user, { ...user, isActive: false }] }],
   ['duplicate unverified consent row', { [center]: [subscriber, { ...subscriber, isEmailVerified: false }] }],
  ]) await check(label, async () => {
   const { access } = await preview(app, dirs)
   assert.equal(access.length, 1)
   assert.equal(access[0].decision.state, 'history-only')
   assert.ok(access[0].decision.reason)
  })
  await check('separate people sharing a source mailbox', async () => {
   const shared = { ...person, emailAddress: 'shared@example.test' }
   const alias = { ...shared, id: 'second-person', userId: null }
   const { review, identity_groups } = await preview(app, { people: [shared, alias], users: [{ ...user, email: shared.emailAddress }] })
   const path = '/api/import/' + review.id
   await admit(app, path, [{ group: identity_groups[0].key, decision: 'separate' }])
   assert.equal((await get(app, path)).access[0].active_member, 0)
  })
  await check('separate identity from an existing person', async () => {
   await post(app, '/api/people', { name: 'Existing person', email: user.email, kind: 'employee' }, 201)
   const { review, identity_groups } = await preview(app, { people: [person], users: [user] })
   const path = '/api/import/' + review.id
   await admit(app, path, [{ group: identity_groups[0].key, decision: 'separate' }])
   const { access } = await get(app, path)
   assert.equal(access[0].decision.state, 'history-only')
   assert.equal(access[0].active_member, 0)
  })
  for (const shape of ['vanta-api-pages', 'vanta-api-pages-2']) await check('incomplete saved review: ' + shape, async () => {
   const bytes = bundle({ users: [user], people: [{ ...person, id: 'legacy-' + shape }], documents: [sample('documents')] })
   const id = crypto.randomUUID(), key = 'import-sources/' + id
   const bucket = await app.mf.getR2Bucket('EXHIBITS')
   await bucket.put(key, bytes)
   const { actor_id, actor_name } = (await get(app, '/api/import')).imports[0]
   const summary = { provider: 'Vanta', shape, classes: [] }
   await app.db.prepare('INSERT INTO import_reviews(id,actor_id,actor_name,staged_at,object_key,archive_sha256,archive_size,summary_json) VALUES(?,?,?,?,?,?,?,?)')
    .bind(id, actor_id, actor_name, new Date().toISOString(), key, createHash('sha256').update(bytes).digest('hex'), bytes.length, JSON.stringify(summary)).run()
   const { error } = await upload(app, bytes, 409)
   assert.ok(error.includes(id))
   assert.match(error, /earlier|legacy|older/i)
  })
  await check('People CSV custody, admission and replay', () => peopleCsv(app))
  await audienceReview(app, check)
 } finally { await app.close() }
}

async function peopleCsv(app) {
 const csv = '\uFEFFName,Email address,Employment status,Groups\r\n"Renée, Li",renee@example.test,Current,"  Ops,\r\n東京  "\r\nFormer,former@example.test,Former,\r\nMissing,,Current,\r\n'
 async function stage() {
  const form = new FormData()
  form.set('file', new File([csv], 'people.csv', { type: 'text/csv' }))
  const res = await app.fetch('/api/import/vanta', { method: 'POST', headers: { origin: app.origin }, body: form })
  assert.equal(res.status, 201)
  return (await res.json()).review
 }
 const before = app.messages.length, review = await stage(), path = '/api/import/' + review.id
 await admit(app, path)
 const { reconciliation } = await get(app, path)
 const group = reconciliation.find(g => g.id === 'people')
 assert.deepEqual([group.source, group.active, group.refused, group.reconciled], [3, 2, 1, true])
 assert.equal((await get(app, path + '/issues')).issues.length, 1)
 const records = (await get(app, path + '/records')).records
 assert.deepEqual(records.find(r => r.fields.email === 'renee@example.test').fields.source_record,
  { Name: 'Renée, Li', 'Email address': 'renee@example.test', 'Employment status': 'Current', Groups: '  Ops,\r\n東京  ' })
 assert.deepEqual(Buffer.from(await (await app.fetch(path + '/source')).arrayBuffer()), Buffer.from(csv))
 assert.equal((await stage()).id, review.id)
 assert.deepEqual((await get(app, path + '/records')).records, records)
 assert.ok(records.every(r => !r.access))
 assert.equal(app.messages.length, before)
}

async function audienceReview(app, check) {
 await post(app, '/api/trust/settings', { postal_address: 'Example Street', notice_days: 30, public_enabled: true, confirmations_enabled: true })
 const oldSlug = 'vanta-' + createHash('sha256').update(JSON.stringify(['orchard', null])).digest('hex').slice(0, 24)
 await post(app, '/api/trust/categories', { slug: oldSlug, name: 'Existing public category' }, 201)
 const { review } = await preview(app, { [center]: [subscriber] })
 const path = '/api/import/' + review.id
 await admit(app, path)
 const { access } = await get(app, path), [audience, group] = access[0].decision.categories
 await check('existing public category collision', async () => {
  assert.notEqual(audience.slug, oldSlug)
  const feed = await get(app, '/trust/feed', { cookie: '' })
  assert.equal(feed.categories.find(c => c.slug === oldSlug)?.name, 'Existing public category')
 })
 await check('audience names on signed-out feed', async () => {
  const feed = await get(app, '/trust/feed', { cookie: '' })
  assert.ok(!feed.categories.some(c => c.name === group.name))
  assert.ok(!(await (await app.fetch('/trust', { headers: { cookie: '' } })).text()).includes(group.name))
 })
 await check('public category selection', async () => {
  const before = app.messages.length
  const response = await app.fetch('/trust/subscribe', { method: 'POST', headers: { cookie: '', origin: app.origin, 'content-type': 'application/json' },
   body: JSON.stringify({ email: 'sample@example.test', categories: [group.slug] }) })
  assert.equal(response.status, 400)
  assert.equal(app.messages.length, before)
 })
 await post(app, '/api/trust/subscribers', { email: subscriber.email, categories: ['security'], reason: 'Owner added security updates' }, 201)
 await check('unrelated active subscription', async () => assert.equal((await get(app, path)).access[0].active_categories, 2))
 await finish(app, path, (await post(app, path + '/undo', { approve: 'undo' })).job, 'undone')
 await check('undo consent history', async () => {
  const { subscriptions, history } = await get(app, '/api/trust/subscribers/export')
  const undone = history.filter(r => r.action === 'unsubscribed' && r.source === 'vanta-import')
  assert.deepEqual(undone.map(r => r.category).sort(), [audience.slug, group.slug].sort())
  assert.equal(subscriptions.find(s => s.category === 'security').state, 'active')
  assert.equal((await get(app, path)).access[0].active_categories, 0)
 })
}
