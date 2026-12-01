import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runtime } from './runtime.mjs'

export async function migrateSprinto(app) {
 const original = await readFile(new URL('../fixtures/sprinto/controls-report.csv', import.meta.url), 'utf8')
 const extra = 'Control name,Status,Framework,Owner,Last checked,Custom notes\nBackups,Passing,SOC 2,,,first\nBackups,Passing,SOC 2,,,second\n'
 const csv = Buffer.from('\uFEFF' + original.replaceAll('\n', '\r\n'))
 const upload = (bytes, { path = '/api/import/sprinto', headers = {}, filename = 'Controls report.csv' } = {}) => {
  const body = new FormData()
  body.set('file', new File([bytes], filename, { type: 'text/csv' }))
  return app.fetch(path, { method: 'POST', headers: { origin: app.origin, ...headers }, body })
 }
 const json = async (path, body, status = 200) => {
  const result = await app.fetch(path, body === undefined ? {} : {
   method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  assert.equal(result.status, status, await result.clone().text())
  return result.json()
 }

 const page = await (await app.fetch('/app/import')).text()
 assert.match(page, /action="\/app\/import\/sprinto"[^>]*>.*accept="\.csv"/s)
 assert.equal((await upload(csv, { headers: { origin: 'https://other.example' } })).status, 403)
 assert.equal((await upload(csv, { headers: { cookie: '' } })).status, 401)
 for (const [bad, reason] of [
  ['Name,Status\nBackups,Passing', /missing columns: Control name, Framework, Owner, Last checked/],
  [original + '\ntoo,few,fields\n', /record 17 has a different number of fields/i],
  [original + '"foo"bar,,,,\n', /unexpected quote/],
 ]) {
  const response = await upload(bad)
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, reason)
 }

 const custom = await upload(extra)
 assert.equal(custom.status, 201)
 const customPreview = await custom.json()
 assert.deepEqual(customPreview.summary.warnings, ['Columns retained in the original CSV only: Custom notes.'])
 assert.equal(customPreview.summary.classes.find(c => c.id === 'frameworks_controls').admitted, 2)

 const responses = await Promise.all([upload(csv), upload(csv, { filename: 'renamed.csv' })])
 const [staged, repeated] = await Promise.all(responses.map(async response => {
  assert.equal(response.status, 201, await response.clone().text())
  return response.json()
 }))
 assert.equal(repeated.review.id, staged.review.id)
 const id = staged.review.id, path = '/api/import/' + id
 assert.equal((await json('/api/import')).imports.filter(r => r.id === id).length, 1)
 assert.equal(staged.summary.provider, 'Sprinto')
 assert.equal(staged.summary.exported_at, null)
 const controls = staged.summary.classes.find(c => c.id === 'frameworks_controls')
 assert.deepEqual([controls.source, controls.admitted, controls.refused], [14, 12, 2])
 assert.match(controls.issues[0].reason, /record 14 duplicates an earlier control/)
 assert.match(controls.issues[1].reason, /record 15 needs a control name/)
 assert.deepEqual((await json(path + '/records')).records, [])

 const { review } = await json(path + '/mapping', { mapping: { identity: [] } })
 const approval = { approve: 'commit', fingerprint: review.fingerprint }
 const { job } = await json(path + '/commit', approval)
 assert.equal(job.state, 'completed')
 const records = (await json(path + '/records?class=frameworks_controls')).records
 assert.equal(records.length, 12)
 assert.ok(records.every(r => r.type === 'control' && r.origin === 'imported' && !r.verified && r.active && r.file === null))
 const privileged = records.find(r => r.source_path === 'sprinto-controls.csv#record=2')
 assert.deepEqual(privileged.fields, {
  name: 'Privileged access, "break glass" accounts', status: 'Passing', framework: 'SOC 2',
  owner: 'María Núñez', last_checked: 'Oct 9, 2026, 09:30 AM',
 })
 assert.ok(records.some(r => r.fields.name === 'Network segmentation\r\nand firewall review'))
 assert.equal(records.filter(r => r.fields.name === 'Production database access').length, 2)
 assert.equal(records.find(r => r.fields.name === 'Production backup restore').fields.last_checked, '2026-10-10T15:16:00Z')
 assert.equal(records.find(r => r.fields.name === 'Annual supplier review').fields.owner, null)
 const originalResponse = await app.fetch(path + '/source')
 assert.match(originalResponse.headers.get('content-disposition'), /sprinto-controls\.csv/)
 assert.deepEqual(Buffer.from(await originalResponse.arrayBuffer()), csv)
 const reviewedPage = await (await app.fetch('/app/import/' + id + '?class=frameworks_controls')).text()
 assert.match(reviewedPage, /Download original CSV/)
 assert.match(reviewedPage, /María Núñez/)

 const again = await upload(csv, { path: '/app/import/sprinto' })
 assert.equal(again.status, 303)
 assert.equal(again.headers.get('location'), '/app/import/' + id)
 assert.equal((await json(path + '/commit', approval)).job.id, job.id)
 assert.deepEqual((await json(path + '/records')).records, records)

 const other = await runtime({ origin: 'http://localhost:8788', ownerEmail: 'owner@other.example' })
 try {
  await other.signin()
  for (const suffix of ['', '/source', '/records', '/export']) assert.equal((await other.fetch(path + suffix)).status, 404)
  assert.deepEqual(await (await other.fetch('/api/import/records')).json(), { records: [] })
  assert.deepEqual(await (await other.fetch('/api/import')).json(), { imports: [] })
  const archive = await app.fetch('/api/archive/export')
  const restore = await other.fetch('/api/archive/restore', { method: 'POST', headers: {
   origin: other.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore',
   'x-evidence-erasure-history': 'unverified acknowledged',
  }, body: await archive.arrayBuffer() })
  assert.equal(restore.status, 200, await restore.clone().text())
  assert.ok((await (await other.fetch('/api/import/records')).json()).records.some(record => record.incumbent === 'Sprinto'))
  // The destination owner receives custody without authority over the source owner's review.
  assert.equal((await other.fetch(path + '/source')).status, 403)
 } finally { await other.close() }

 assert.equal((await json(path + '/undo', { approve: 'undo' })).job.state, 'undone')
 assert.equal((await json(path + '/records')).records.filter(r => r.active).length, 0)
 assert.equal((await json(path + '/export')).records.length, 12)
}
