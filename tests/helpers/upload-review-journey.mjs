import assert from 'node:assert/strict'
import { pdfFixture } from './pdf-fixture.mjs'

export async function uploadReviewJourney(app) {
 const get = async (path, format = 'json') => {
  const response = await app.fetch(path)
  assert.equal(response.status, 200)
  return response[format]()
 }
 const post = async (path, body) => {
  const response = await app.fetch(path, { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal(response.status, 201)
  return response.json()
 }
 const { id } = await post('/api/programs', { framework: 'soc2', name: 'Access review readiness', legal_entity: 'Northstar Cloud', report_type: 'Type II', audit_from: '2026-10-01', audit_to: '2026-12-31' })
 const wording = 'Quarterly access review with reviewer sign-off'
 const created = await app.fetch('/app/controls', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ name: 'Review access to customer data', group: 'Access', proof: wording, cadence: 'quarterly' }) })
 assert.equal(created.status, 303)
 const requirementPath = created.headers.get('location')
 const requirement = async () => (await get('/api/desk')).requirements.find(row => requirementPath.endsWith('/' + row.id))
 const { control_id } = await requirement()
 await post(`/api/controls/${control_id}/mappings`, { framework: 'soc2', edition: 'tsc-2017-pof-2022', ref: 'CC6.2', reason: 'Customer data access is reviewed quarterly.' })

 const signOff = 'Reviewer sign-off: Pat Rivera'
 const samples = [
  { filename: 'prior-quarter.pdf', verdict: 'Outdated', date: '2026-09-29', signOff, pages: [2] },
  { filename: 'unsigned-review.pdf', verdict: 'Missing element', date: '2026-10-08', signOff: 'Reviewer sign-off: Pending', pages: [2, 3] },
  { filename: 'signed-review.pdf', verdict: 'Likely meets', date: '2026-10-09', signOff, pages: [1, 2, 3] },
 ]
 const exhibits = []
 for (const sample of samples) {
  const pages = ['Customer data access review', `Review date: ${sample.date}`, sample.signOff]
  const bytes = pdfFixture(pages.map(line => [line]))
  const body = new FormData()
  for (const [key, value] of Object.entries({ source: 'Quarterly review record', covered_from: '2026-10-01', covered_to: '2026-12-31' })) body.set(key, value)
  body.set('file', new File([bytes], sample.filename, { type: 'application/pdf' }))
  const uploaded = await app.fetch(requirementPath + '/uploads', { method: 'POST', headers: { origin: app.origin }, body })
  assert.equal(uploaded.status, 303)
  const path = uploaded.headers.get('location'), api = path.replace('/app/', '/api/')
  const html = await get(path, 'text'), receipt = await get(api)
  assert.ok(html.includes(`<strong>${sample.verdict}</strong>`))
  assert.ok(html.includes(`<a href="${requirementPath}?date=2026-10-01"><q>${wording}</q></a>`))
  assert.ok(html.includes('name="disposition" value="accepted"') && html.includes('name="disposition" value="dismissed"'))
  for (const number of sample.pages) assert.ok(html.includes(`PDF page ${number} · <q>${pages[number - 1]}</q>`))
  if (sample.verdict === 'Missing element') assert.match(html, /reviewer sign-off is missing or incomplete/)
  assert.equal(receipt.origin, 'manually-asserted')
  exhibits.push({ path, api, bytes, receipt, fingerprint: html.match(/name="fingerprint" value="([a-f0-9]{64})"/)[1] })
 }

 const readiness = async () => (await get('/api/programs/' + id)).readiness
 const before = await readiness(), requirementBefore = await requirement()
 const mapped = before.requirements.find(row => row.ref === 'CC6.2')
 assert.ok(mapped.controls.some(control => control.evidence.some(evidence => evidence.id === requirementBefore.id)))
 assert.equal(mapped.ready, false)
 const [outdated, unsigned, signed] = exhibits
 assert.equal((await app.fetch(signed.path, { headers: { cookie: '' } })).status, 401)
 const decide = (exhibit, disposition, headers = {}, fingerprint = exhibit.fingerprint) => app.fetch(exhibit.path + '/review-decision', {
  method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ disposition, fingerprint }),
 })
 assert.equal((await decide(outdated, 'dismissed', { cookie: '' })).status, 401)
 assert.equal((await decide(outdated, 'dismissed', { origin: 'https://foreign.test' })).status, 403)
 assert.equal((await decide(outdated, 'dismissed', {}, signed.fingerprint)).status, 409)
 assert.equal((await decide(outdated, 'dismissed')).status, 303)
 const repeated = await Promise.all([decide(signed, 'accepted'), decide(signed, 'accepted')])
 assert.deepEqual(repeated.map(r => r.status).sort(), [303, 409])
 assert.match(await get(outdated.path, 'text'), /Finding dismissed by Evidence owner/)
 assert.match(await get(signed.path, 'text'), /Finding accepted by Evidence owner/)
 assert.match(await get(unsigned.path, 'text'), /Accept finding/)
 const audit = (await get('/api/audit?action=agent.evidence-review-decided')).entries
 assert.deepEqual(Object.fromEntries(audit.map(row => [row.revision, row.detail])), { [outdated.fingerprint]: 'dismissed', [signed.fingerprint]: 'accepted' })
 assert.equal(audit.length, 2)
 for (const { path, api, bytes, receipt } of exhibits) {
  assert.deepEqual(await get(api), receipt)
  assert.deepEqual(Buffer.from(await get(path + '/download', 'arrayBuffer')), bytes)
 }
 assert.deepEqual(await requirement(), requirementBefore)
 assert.deepEqual(await readiness(), before)
}
