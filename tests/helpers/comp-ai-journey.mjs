import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { digest, zip } from '../fixtures/drata/fixture.mjs'
import { compAIPdfOnly, reportName } from '../fixtures/comp-ai/pdf-only.mjs'
import { runtime } from './runtime.mjs'

const upload = (app, path, bytes, headers = { origin: app.origin }) => {
 const body = new FormData()
 body.set('file', new File([bytes], 'atelier-nord-export.zip', { type: 'application/zip' }))
 return app.fetch(path, { method: 'POST', headers, body })
}
const post = (app, path, body) => app.fetch(path, {
 method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const records = async app => (await (await app.fetch('/api/import/records')).json()).records
const at = id => '/api/import/' + id
const source = async (app, id) => {
 const response = await app.fetch(at(id) + '/source')
 assert.equal(response.status, 200)
 assert.match(response.headers.get('content-disposition'), /comp-ai-source\.zip/)
 return Buffer.from(await response.arrayBuffer())
}

export async function migrateCompAI() {
 const fixture = await readFile(new URL('../fixtures/comp-ai/atelier-nord-export.zip', import.meta.url))
 const alpha = await runtime()
 let beta, restored
 try {
  const alphaCookie = await alpha.signin()
  assert.match(await (await alpha.fetch('/app/import')).text(), /action="\/app\/import\/comp-ai"/)
  assert.match(await (await alpha.fetch('/app/import/shape')).text(), /Include raw JSON files/)
  const path = '/api/import/comp-ai'
  assert.equal((await upload(alpha, path, fixture, { origin: alpha.origin, cookie: '' })).status, 401)
  assert.equal((await upload(alpha, path, fixture, { origin: 'https://outside.example.test' })).status, 403)
  const wrongOrg = zip([
   ['atelier/manifest.json', JSON.stringify({ organization: 'Atelier', organizationId: 'org_atelier', exportedAt: '2026-10-10T12:00:00.000Z', tasksCount: 0, totalAttachments: 0, hasFailures: false, failedTasks: [], tasks: [] })],
   ['other/another-task/00-summary.pdf', 'Another organization'],
  ])
  const refused = await upload(alpha, path, wrongOrg)
  assert.equal(refused.status, 400)
  assert.match((await refused.json()).error, /just the organization/)
  assert.deepEqual((await (await alpha.fetch('/api/import')).json()).imports, [])

  const responses = await Promise.all([upload(alpha, '/app/import/comp-ai', fixture), upload(alpha, path, fixture)])
  assert.equal(responses[0].status, 303)
  assert.equal(responses[1].status, 201)
  const { review, summary } = await responses[1].json()
  assert.equal(responses[0].headers.get('location'), '/app/import/' + review.id)
  assert.equal(summary.shape, 'comp-ai-auditor-evidence')
  assert.equal(summary.exported_at, '2026-10-10T12:00:00.000Z')
  assert.equal(summary.archive_sha256, await digest(fixture))
  assert.deepEqual(await source(alpha, review.id), fixture)
  const history = summary.classes.find(row => row.id === 'test_history')
  assert.deepEqual([history.source, history.admitted, history.refused], [19, 16, 3])
  assert.ok(history.issues.some(issue => /Duplicate source id/.test(issue.reason)))
  assert.ok(history.issues.some(issue => /invalid id, date or count/.test(issue.reason)))
  assert.ok(history.issues.some(issue => /failed to export/.test(issue.reason)))
  const exhibits = summary.classes.find(row => row.id === 'exhibits')
  assert.deepEqual([exhibits.source, exhibits.admitted, exhibits.refused], [7, 6, 1])
  assert.match(exhibits.issues[0].reason, /marked this attachment as missing/)
  assert.ok(summary.warnings.some(warning => /evaluationReason, logs, output, error and results/.test(warning)))
  assert.match(await (await alpha.fetch('/app/import/' + review.id)).text(), /Save reviewed counts/)
  assert.deepEqual(await records(alpha), [])
  assert.equal((await post(alpha, at(review.id) + '/commit', { approve: 'commit', fingerprint: 'unreviewed' })).status, 409)
  const appPath = '/app/import/' + review.id
  const form = (action, body) => alpha.fetch(appPath + '/' + action, {
   method: 'POST', headers: { origin: alpha.origin }, body: new URLSearchParams(body),
  })
  assert.equal((await form('mapping', {})).status, 303)
  const saved = await (await alpha.fetch(at(review.id))).json()
  const approved = { approve: 'commit', fingerprint: saved.review.fingerprint }
  assert.equal((await form('commit', approved)).status, 303)
  const committed = await (await alpha.fetch(at(review.id))).json()
  assert.equal(committed.job.state, 'completed')

  const admitted = await records(alpha)
  assert.equal(admitted.length, 22)
  assert.ok(admitted.every(row => row.incumbent === 'Comp AI' && row.origin === 'imported' && row.verified === false && row.exported_at === summary.exported_at))
  const run = admitted.find(row => row.fields.id === 'run_academy0003')
  assert.equal(run.source_id, 'tsk_3a81c2de/app_automation/check_2b14d6f1/run_academy0003')
  assert.match(run.source_path, /app-revue-acc-s-2b14d6f1\.json#\/runs\/2$/)
  assert.deepEqual([run.fields.title, run.fields.status, run.fields.failedCount, run.fields.startedAt], ['Revue, "accès"', 'failed', 1, '2026-09-03T08:15:00.125Z'])
  const rawFile = admitted.find(row => row.type === 'automation raw JSON')
  const raw = await alpha.fetch(at(review.id) + '/exhibit/' + rawFile.id)
  assert.equal(raw.status, 200)
  const rawBytes = Buffer.from(await raw.arrayBuffer())
  assert.equal(await digest(rawBytes), rawFile.file.sha256)
  const automation = admitted.find(row => row.type === 'automation')
  const originalJson = JSON.parse(rawBytes)
  for (const [field, value] of Object.entries(originalJson.automation)) assert.deepEqual(automation.fields[field], value)
  assert.equal(originalJson.runs[2].id, run.fields.id)
  assert.ok(Object.hasOwn(originalJson.runs[2], 'results'))
  assert.equal(admitted.find(row => row.fields.id === 'run_academy0009').fields.completedAt, null)
  assert.equal(admitted.find(row => row.source_id === 'tsk_f214ba97').fields.title, '保持')
  const attachment = admitted.find(row => row.type === 'task attachment' && row.file.name.startsWith('Revue'))
  assert.equal(attachment.fields.task_id, 'tsk_3a81c2de')
  const original = await alpha.fetch(at(review.id) + '/exhibit/' + attachment.id)
  assert.equal(original.status, 200)
  const bytes = Buffer.from(await original.arrayBuffer())
  assert.equal(bytes.toString(), 'Revue trimestrielle, équipe « Nord »\n')
  assert.equal(attachment.file.sha256, await digest(bytes))
  assert.equal((await alpha.db.prepare('SELECT COUNT(*) AS total FROM receipts').first()).total, 0)

  const repeated = await upload(alpha, path, fixture)
  assert.equal((await repeated.json()).review.id, review.id)
  assert.equal((await post(alpha, at(review.id) + '/commit', approved)).status, 200)
  assert.deepEqual(await records(alpha), admitted)
  assert.equal((await (await alpha.fetch('/api/import')).json()).imports.length, 1)

  beta = await runtime({ ownerEmail: 'owner@elsewhere.example.test', origin: 'http://127.0.0.1:8788' })
  await beta.signin()
  assert.equal((await beta.fetch(at(review.id) + '/source')).status, 404)
  assert.equal((await beta.fetch('/api/import/records', { headers: { cookie: alphaCookie } })).status, 401)
  assert.deepEqual(await records(beta), [])
  const betaUpload = await upload(beta, path, fixture)
  assert.equal(betaUpload.status, 201)
  const betaId = (await betaUpload.json()).review.id
  assert.notEqual(betaId, review.id)
  assert.deepEqual(await records(beta), [])
  const betaPlan = await post(beta, at(betaId) + '/mapping', { mapping: { identity: [] } })
  assert.equal(betaPlan.status, 200)
  const betaCommit = await post(beta, at(betaId) + '/commit', { approve: 'commit', fingerprint: (await betaPlan.json()).review.fingerprint })
  assert.equal((await betaCommit.json()).job.state, 'completed')
  assert.deepEqual(await records(alpha), admitted)

  const archive = await alpha.fetch('/api/archive/export')
  assert.equal(archive.status, 200)
  const backup = await archive.arrayBuffer()
  restored = await runtime()
  await restored.signin()
  const recovery = await restored.fetch('/api/archive/restore', {
   method: 'POST', body: backup,
   headers: { origin: restored.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged' },
  })
  assert.equal(recovery.status, 200)
  assert.deepEqual(await records(restored), admitted)
  const retained = await (await restored.mf.getR2Bucket('EXHIBITS')).get(review.object_key)
  assert.deepEqual(Buffer.from(await retained.arrayBuffer()), fixture)
  assert.equal((await post(restored, at(review.id) + '/resume', {})).status, 403)

  const undone = await post(alpha, at(review.id) + '/undo', { approve: 'undo' })
  assert.equal(undone.status, 200)
  assert.equal((await undone.json()).job.state, 'undone')
  assert.deepEqual(await records(alpha), [])
  assert.deepEqual(await source(alpha, review.id), fixture)
  assert.equal((await (await upload(alpha, path, fixture)).json()).review.id, review.id)
  assert.deepEqual(await records(alpha), [])
  assert.equal((await records(beta)).length, admitted.length)
  assert.deepEqual(await source(beta, betaId), fixture)
 } finally {
  await restored?.close()
  await beta?.close()
  await alpha.close()
 }
}

export async function migrateCompAIPdfOnly() {
 const app = await runtime()
 try {
  await app.signin()
  const path = '/api/import/comp-ai'
  assert.equal((await upload(app, path, compAIPdfOnly({ traversal: true }))).status, 400)
  const response = await upload(app, path, compAIPdfOnly())
  assert.equal(response.status, 201)
  const { review, summary } = await response.json()
  const files = summary.classes.find(row => row.id === 'exhibits')
  assert.deepEqual([files.source, files.admitted, files.unsupported, files.refused], [5, 4, 1, 0])
  assert.match(files.issues[0].id, /unexpected\.txt$/)
  assert.ok(summary.classes.find(row => row.id === 'test_history').absent.some(field => /raw JSON/.test(field.what)))
  const mapping = await post(app, at(review.id) + '/mapping', { mapping: { identity: [] } })
  const committed = await post(app, at(review.id) + '/commit', { approve: 'commit', fingerprint: (await mapping.json()).review.fingerprint })
  assert.equal((await committed.json()).job.state, 'completed')
  const admitted = await records(app)
  const attachment = admitted.find(row => row.file?.name === reportName)
  assert.equal(attachment.file.path.split('/').at(-1), reportName)
  assert.equal(await (await app.fetch(at(review.id) + '/exhibit/' + attachment.id)).text(), 'Signed review')
  const empty = admitted.find(row => row.file?.name === 'empty.txt')
  assert.equal((await app.fetch(at(review.id) + '/exhibit/' + empty.id)).status, 200)
  const incomplete = await upload(app, path, compAIPdfOnly({ unpairedJson: true }))
  assert.equal(incomplete.status, 201)
  const { warnings } = (await incomplete.json()).summary
  assert.ok(warnings.some(warning => /no matching raw JSON file/.test(warning)))
  assert.ok(warnings.some(warning => /no matching automation report/.test(warning)))
 } finally {
  await app.close()
 }
}
