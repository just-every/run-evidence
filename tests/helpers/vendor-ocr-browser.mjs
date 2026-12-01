import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { scannedPdfFixture } from './pdf-fixture.mjs'

export async function vendorOcrBrowser({ page, context, origin, person, capture }) {
 const width = 1120, height = 460
 const data = await page.evaluate(({ width, height }) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  return [
   ['SOC 2 Type II', 'Period: 2026-01-01 to 2026-03-31', 'Service auditor: Harbour Assurance LLP', 'Opinion: qualified'],
   [],
   ['Tested-control exception: The access review was late.', 'CUEC 1: Review supplier access quarterly.'],
  ].map(lines => {
   ctx.fillStyle = 'white'
   ctx.fillRect(0, 0, width, height)
   ctx.font = '32px Arial'
   ctx.fillStyle = 'black'
   lines.forEach((line, i) => ctx.fillText(line, 48, 75 + i * 54))
   return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]
  })
 }, { width, height })
 const original = scannedPdfFixture(data.map(image => Buffer.from(image, 'base64')), width, height)
 const sha = createHash('sha256').update(original).digest('hex')
 const registration = await page.request.post(origin + '/api/vendors', { headers: { origin }, data: { name: 'Scanned report supplier ' + page.viewportSize().width, criticality: 'low' } })
 assert.equal(registration.status(), 201, await registration.text())
 const { id: vendor } = await registration.json()
 const api = `${origin}/api/vendors/${vendor}`
 const upload = await page.request.post(api + '/documents', {
  headers: { origin },
  multipart: { kind: 'soc2', file: { name: 'scanned-soc2.pdf', mimeType: 'application/pdf', buffer: original } },
 })
 assert.equal(upload.status(), 201, await upload.text())
 const { id } = await upload.json()
 const route = api + '/documents/' + id
 const ocrRoute = route + '/reviews/ocr'
 const source = await page.request.get(ocrRoute)
 assert.equal(source.status(), 200, await source.text())
 assert.deepEqual(await source.json(), { document_sha256: sha, page_count: 3, unreadable_pages: [1, 2, 3] })
 assert.equal((await page.request.post(route + '/reviews', { headers: { origin }, data: {} })).status(), 422)
 assert.equal((await page.request.post(ocrRoute, { headers: { origin: 'https://outside.example' }, data: {} })).status(), 403)
 assert.equal((await page.request.post(ocrRoute, { headers: { origin }, data: { document_sha256: '', pages: ['', '', ''] } })).status(), 409)
 assert.equal((await page.request.post(ocrRoute, { headers: { origin }, data: { document_sha256: sha, pages: [''] } })).status(), 400)
 const before = await (await page.request.get(api)).json()
 assert.equal(before.profile.risk_tier, 'low')
 assert.deepEqual(before.findings, [])
 assert.deepEqual((await (await page.request.get(route + '/reviews')).json()).reviews, [])

 // The real browser renderer, worker and language data all come from Evidence.
 const outbound = []
 const onlyLocal = request => {
  if (new URL(request.request().url()).origin === origin) return request.continue()
  outbound.push(request.request().url())
  return request.abort()
 }
 await context.route('**/*', onlyLocal)
 try {
  await page.goto(`${origin}/app/vendors/${vendor}/documents/${id}/reviews`)
  await page.getByRole('button', { name: 'Prepare review with on-device OCR' }).click()
  await page.getByRole('heading', { name: 'Vendor document review', exact: true }).waitFor({ timeout: 60_000 })
  const review = page.url(), reviewApi = review.replace('/app/', '/api/')
  const { snapshot } = await (await page.request.get(reviewApi)).json()
  assert.deepEqual(snapshot.ocr_pages, [1, 3])
  assert.deepEqual(snapshot.fields.filter(f => ['opinion', 'exception', 'cuec'].includes(f.kind)).map(f => [f.kind, f.page]),
   [['opinion', 1], ['exception', 3], ['cuec', 3]])
  assert.equal(snapshot.fields.find(f => f.kind === 'opinion').value, 'qualified')
  await page.getByText('Page 2: unreadable after OCR.', { exact: false }).waitFor()
  await capture('vendor-ocr-proposal')

  for (const field of snapshot.fields) {
   const citation = await page.request.get(reviewApi + '/pages/' + field.page)
   assert.equal(citation.status(), 200)
   const result = await citation.json()
   assert.equal(result.extraction_method, 'ocr')
   assert.equal(result.document_sha256, sha)
   assert.ok(result.text.includes(field.quote))
  }
  const blank = await (await page.request.get(reviewApi + '/pages/2')).json()
  assert.equal(blank.text, '')
  assert.equal(blank.extraction_method, 'unreadable')
  await page.getByRole('link', { name: 'Source page 3', exact: true }).first().click()
  await page.locator('canvas[data-vendor-pdf-page="3"]').waitFor({ state: 'visible' })
  await page.getByRole('link', { name: 'Download original PDF; page 3' }).waitFor()
  await capture('vendor-ocr-source')

  const proposed = await (await page.request.get(api)).json()
  assert.deepEqual(proposed.findings, before.findings)
  assert.equal(proposed.profile.risk_tier, before.profile.risk_tier)
  assert.deepEqual(await (await page.request.get(route + '/download')).body(), original)
  await page.goto(review)
  await page.getByLabel('Named reviewer', { exact: true }).selectOption(person)
  await page.getByLabel('Decision reason').fill('Compared both transcriptions with their original images and inspected the blank page.')
  await page.getByRole('button', { name: 'Record exact decision' }).click()
  await page.getByRole('heading', { name: 'approved', exact: true }).waitFor()
  const approved = await (await page.request.get(api)).json()
  assert.equal(approved.profile.risk_tier, 'high')
  assert.equal(approved.findings.length, before.findings.length + 2)
  assert.ok(approved.findings.some(f => f.source_ref === id && /^exception:/.test(f.title) && /page 3:/.test(f.detail)))
  assert.deepEqual(await (await page.request.get(route + '/download')).body(), original)
  assert.deepEqual(outbound, [])
 } finally {
  await context.unroute('**/*', onlyLocal)
 }
}
