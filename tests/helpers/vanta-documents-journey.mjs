import assert from 'node:assert/strict'
import { digest, zip } from '../fixtures/drata/fixture.mjs'
import { runtime } from './runtime.mjs'

export async function migrateVantaDocuments(app) {
 const files = [
  ['Reviews/Annual review – Montréal.txt', Buffer.from('First review\n')],
  ['Reviews/Previous/Annual review – Montréal.txt', Buffer.from('Previous review\n')],
  ['Screenshots/proof.bin', Buffer.from([0, 0xff, 7, 42])],
 ]
 const bytes = zip(files, { deflate: true })
 const nativeRecords = await app.fetch('/api/desk').then(response => response.json())
 const upload = (original, { path = '/api/import/vanta-documents', headers = {}, filename = 'Documents.zip' } = {}) => {
  const body = new FormData()
  body.set('file', new File([original], filename, { type: 'application/zip' }))
  return app.fetch(path, { method: 'POST', headers: { origin: app.origin, ...headers }, body })
 }
 const json = async (path, body, status = 200) => {
  const response = await app.fetch(path, body === undefined ? {} : {
   method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  assert.equal(response.status, status, await response.clone().text())
  return response.json()
 }

 const page = await app.fetch('/app/import').then(response => response.text())
 assert.match(page, /action="\/app\/import\/vanta-documents"[^>]*>.*Vanta Documents ZIP/s)
 assert.equal((await upload(bytes, { headers: { origin: 'https://other.example' } })).status, 403)
 assert.equal((await upload(bytes, { headers: { cookie: '' } })).status, 401)
 const before = (await json('/api/import')).imports.length
 for (const bad of [
  Buffer.from('not a ZIP'),
  zip([['Documents/', '']]),
  zip([['../elsewhere.txt', 'Invalid']]),
  zip([['same.txt', 'First'], ['SAME.txt', 'Second']]),
 ]) assert.equal((await upload(bad)).status, 400)
 assert.equal((await json('/api/import')).imports.length, before)

 const responses = await Promise.all([upload(bytes), upload(bytes, { filename: 'renamed.zip' })])
 const [staged, repeated] = await Promise.all(responses.map(async response => {
  assert.equal(response.status, 201, await response.clone().text())
  return response.json()
 }))
 assert.equal(repeated.review.id, staged.review.id)
 const id = staged.review.id, path = '/api/import/' + id
 assert.equal((await json('/api/import')).imports.length, before + 1)
 assert.equal(staged.summary.provider, 'Vanta')
 assert.equal(staged.summary.shape, 'vanta-documents')
 assert.equal(staged.summary.exported_at, null)
 assert.equal(staged.summary.archive_sha256, await digest(bytes))
 const exhibit = staged.summary.classes.find(c => c.id === 'exhibits')
 assert.deepEqual([exhibit.source, exhibit.admitted, exhibit.refused], [files.length, files.length, 0])
 assert.ok(staged.summary.classes.every(c => c.absent.length))
 const preview = await json(path)
 const summary = await Promise.all(files.map(async ([path, content]) => ({
  path, name: path.split('/').at(-1), size: content.length, sha256: await digest(content),
 })))
 assert.deepEqual(preview.document_files, summary)
 const reviewPage = await app.fetch('/app/import/' + id).then(response => response.text())
 assert.match(reviewPage, /Document preview/)
 assert.ok(summary.every(file => reviewPage.includes(file.path) && reviewPage.includes(file.sha256)))
 assert.deepEqual((await json(path + '/records')).records, [])

 const { review } = await json(path + '/mapping', { mapping: { identity: [] } })
 await json(path + '/commit', { fingerprint: review.fingerprint }, 409)
 await json(path + '/commit', { approve: 'commit', fingerprint: 'stale' }, 409)
 const approval = { approve: 'commit', fingerprint: review.fingerprint }
 const { job } = await json(path + '/commit', approval)
 assert.equal(job.state, 'completed')
 const { records } = await json(path + '/records?class=exhibits')
 assert.equal(records.length, files.length)
 for (const [file, content] of files) {
  const record = records.find(r => r.source_path === file)
  assert.equal(record.source_id, file)
  assert.deepEqual(record.file, summary.find(f => f.path === file))
  assert.deepEqual([record.incumbent, record.origin, record.verified, record.active], ['Vanta', 'imported', false, true])
  const downloaded = await app.fetch(path + '/exhibit/' + record.id)
  assert.equal(downloaded.status, 200)
  assert.equal(downloaded.headers.get('content-type'), 'application/octet-stream')
  assert.match(downloaded.headers.get('content-disposition'), /^attachment; .*filename\*=UTF-8''/)
  assert.ok(downloaded.headers.get('content-disposition').endsWith(encodeURIComponent(record.file.name)))
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), content)
 }
 const original = await app.fetch(path + '/source')
 assert.match(original.headers.get('content-disposition'), /vanta-documents\.zip/)
 assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes)
 assert.deepEqual(await app.fetch('/api/desk').then(response => response.json()), nativeRecords)

 const again = await upload(bytes, { path: '/app/import/vanta-documents' })
 assert.equal(again.status, 303)
 assert.equal(again.headers.get('location'), '/app/import/' + id)
 assert.equal((await json(path + '/commit', approval)).job.id, job.id)
 assert.deepEqual((await json(path + '/records')).records, records)

 const other = await runtime({ origin: 'http://localhost:8788', ownerEmail: 'owner@other.example' })
 try {
  await other.signin()
  for (const suffix of ['', '/source', '/records', '/export', '/exhibit/' + records[0].id]) {
   assert.equal((await other.fetch(path + suffix)).status, 404)
  }
  assert.deepEqual(await other.fetch('/api/import/records').then(response => response.json()), { records: [] })
  assert.deepEqual(await other.fetch('/api/import').then(response => response.json()), { imports: [] })

  assert.equal((await json(path + '/undo', { approve: 'undo' })).job.state, 'undone')
  const unlinked = (await json(path + '/export')).records
  assert.deepEqual(unlinked, records.map(record => ({ ...record, active: false })))
  assert.deepEqual(Buffer.from(await app.fetch(path + '/source').then(response => response.arrayBuffer())), bytes)

  const archive = await app.fetch('/api/archive/export')
  assert.equal(archive.status, 200)
  const restored = await other.fetch('/api/archive/restore', {
   method: 'POST', body: await archive.arrayBuffer(),
   headers: { origin: other.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged' },
  })
  assert.equal(restored.status, 200, await restored.clone().text())
  const stored = await (await other.mf.getR2Bucket('EXHIBITS')).get(staged.review.object_key)
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), bytes)
  assert.equal((await other.fetch(path + '/source')).status, 403)
 } finally { await other.close() }
}
