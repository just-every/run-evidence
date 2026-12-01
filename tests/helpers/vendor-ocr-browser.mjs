import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { scannedPdfFixture } from './pdf-fixture.mjs'
import { runtime } from './runtime.mjs'

export async function vendorOcrBrowser({ page, context, origin, person, program, otherVendor, capture }) {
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
 const foreignRoute = ocrRoute.replace(vendor, otherVendor)
 assert.equal((await page.request.get(foreignRoute)).status(), 404)
 assert.equal((await page.request.post(foreignRoute, { headers: { origin }, data: { document_sha256: sha, pages: ['', '', ''] } })).status(), 404)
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
  const canvas = page.locator('canvas[data-vendor-pdf-page="3"]')
  await canvas.waitFor({ state: 'visible' })
  assert.ok(await canvas.evaluate(image => {
   const pixels = image.getContext('2d').getImageData(0, 0, image.width, image.height).data
   return pixels.some((red, i) => i % 4 === 0 && red < 64 && pixels[i + 3] > 200)
  }), 'the cited scan displays dark text on the original page image')
  await page.getByRole('link', { name: 'Download original PDF; page 3' }).waitFor()
  await capture('vendor-ocr-source')

  const proposed = await (await page.request.get(api)).json()
  assert.deepEqual(proposed.findings, before.findings)
  assert.equal(proposed.profile.risk_tier, before.profile.risk_tier)
  assert.deepEqual(await (await page.request.get(route + '/download')).body(), original)
  let decisionPage = review
  let correctedPassage
  if (page.viewportSize().width === 1440) {
   // The client can submit imperfect OCR. A named decision still has to use
   // the latest review, with corrections inspectable beside the original image.
   const wrong = snapshot.pages[2].replace('was late.', 'was fate.')
   assert.notEqual(wrong, snapshot.pages[2])
   const recheck = await page.request.post(ocrRoute, { headers: { origin }, data: {
    document_sha256: sha, pages: [snapshot.pages[0], '', wrong],
   } })
   assert.equal(recheck.status(), 201, await recheck.text())
   const secondReview = origin + (await recheck.json()).location
   await page.goto(secondReview)
   const secondApi = secondReview.replace('/app/', '/api/')
   const second = await (await page.request.get(secondApi)).json()
   const field = second.snapshot.fields.find(f => f.kind === 'exception')
   const quote = 'Tested-control exception: The access review was late.'
   correctedPassage = quote
   const correction = { snapshot_hash: second.review.snapshot_hash, field_id: field.id, value: 'The access review was late.', page: '3', quote, reason: 'Transcribed the original image.' }
   assert.equal((await page.request.post(secondApi + '/correct', { headers: { origin }, data: correction })).status(), 400)
   assert.equal((await page.request.post(secondApi + '/correct', { headers: { origin }, data: { ...correction, page: '2', reviewer_transcription: 'yes' } })).status(), 400)
   await page.getByLabel('Field', { exact: true }).selectOption(field.id)
   await page.getByLabel('Corrected value').fill(correction.value)
   await page.getByLabel('Source page', { exact: true }).fill(correction.page)
   await page.getByLabel('Exact source passage').fill(correction.quote)
   await page.getByLabel('I transcribed this passage', { exact: false }).check()
   await page.getByLabel('Correction reason').fill(correction.reason)
   await page.getByRole('button', { name: 'Retain corrected revision' }).click()
   await page.waitForURL(url => url.href !== secondReview)
   decisionPage = page.url()
   const decisionApi = decisionPage.replace('/app/', '/api/')
   const corrected = await (await page.request.get(decisionApi)).json()
   assert.equal(corrected.snapshot.fields.find(f => f.id === field.id).reviewer_transcription, true)
   const citedPage = await (await page.request.get(decisionApi + '/pages/3')).json()
   assert.equal(citedPage.text, wrong)
   assert.deepEqual(citedPage.reviewer_transcriptions, [quote])
   assert.deepEqual((await (await page.request.get(secondApi)).json()).snapshot, second.snapshot)
   assert.equal((await page.request.post(secondApi + '/decision', { headers: { origin }, data: {
    snapshot_hash: second.review.snapshot_hash, reviewer_person_id: person, decision: 'approved', reason: 'Stale proposal',
   } })).status(), 409)
   assert.deepEqual((await (await page.request.get(api)).json()).findings, [])
  }
  await page.goto(decisionPage)
  await page.getByLabel('Named reviewer', { exact: true }).selectOption(person)
  await page.getByLabel('Decision reason').fill('Compared both transcriptions with their original images and inspected the blank page.')
  await page.getByRole('button', { name: 'Record exact decision' }).click()
  await page.getByRole('heading', { name: 'approved', exact: true }).waitFor()
  const approved = await (await page.request.get(api)).json()
  assert.equal(approved.profile.risk_tier, 'high')
  assert.equal(approved.findings.length, before.findings.length + 2)
  assert.ok(approved.findings.some(f => f.source_ref === id && /^exception:/.test(f.title) && /page 3:/.test(f.detail)))
  assert.deepEqual(await (await page.request.get(route + '/download')).body(), original)
  if (page.viewportSize().width === 1440) {
   const reviewId = new URL(decisionPage).pathname.split('/').at(-1)
   const sources = origin + '/api/questionnaires/sources'
   const select = quote => page.request.post(sources, { headers: { origin }, data: { kind: 'audit-report', source_id: reviewId, quote } })
   assert.equal((await select('The access review was fate.')).status(), 400)
   const selected = await select(correctedPassage)
   assert.equal(selected.status(), 201, await selected.text())
   const { id: sourceId } = await selected.json()
   const list = await (await page.request.get(origin + '/api/questionnaires')).json()
   const source = list.sources.find(s => s.id === sourceId)
   assert.equal(source.state, 'fail')
   assert.equal(source.href, new URL(decisionPage).pathname + '/pages/3')
   const questionnaire = await page.request.post(origin + '/api/questionnaires', { headers: { origin }, multipart: {
    name: 'OCR citation review', program_id: program, id_column: 'id', question_column: 'question', answer_column: 'answer',
    file: { name: 'ocr-citations.csv', mimeType: 'text/csv', buffer: Buffer.from('id,question,answer\nQ1,What access review exception was reported?,\n') },
   } })
   assert.equal(questionnaire.status(), 201, await questionnaire.text())
   const drafts = '/api/questionnaires/' + (await questionnaire.json()).id + '/drafts'
   const draft = await (await page.request.post(origin + drafts, { headers: { origin }, data: {} })).json()
   const edit = await page.request.post(`${origin}${drafts}/${draft.id}/edit`, { headers: { origin }, data: { snapshot_hash: draft.snapshot_hash, question_id: 'Q1', source_id: sourceId } })
   assert.equal(edit.status(), 201, await edit.text())
   const draftPath = drafts + '/' + (await edit.json()).id
   const archive = await (await page.request.get(origin + '/api/archive/export')).body()
   const decisionApi = new URL(decisionPage.replace('/app/', '/api/')).pathname
   const expected = await (await page.request.get(origin + decisionApi)).json()
   const target = await runtime()
   try {
    await target.signin()
    const restore = await target.fetch('/api/archive/restore', { method: 'POST', headers: {
     origin: target.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged',
    }, body: archive })
    assert.equal(restore.status, 200, await restore.text())
    const restored = await (await target.fetch(decisionApi)).json()
    assert.deepEqual(restored.snapshot, expected.snapshot)
    assert.deepEqual(restored.decision, expected.decision)
    assert.deepEqual(Buffer.from(await (await target.fetch(new URL(route).pathname + '/download')).arrayBuffer()), original)
    const restoredSources = await (await target.fetch('/api/questionnaires')).json()
    assert.deepEqual(restoredSources.sources.find(s => s.id === sourceId), source)
    const restoredDraft = await (await target.fetch(draftPath)).json()
    assert.deepEqual(restoredDraft.snapshot.answers[0].citations, [source])
   } finally { await target.close() }
  }
  assert.deepEqual(outbound, [])
 } finally {
  await context.unroute('**/*', onlyLocal)
 }
}
