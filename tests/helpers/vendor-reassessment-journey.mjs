import assert from 'node:assert/strict'

export async function vendorReassessmentJourney(runtime) {
 const app = await runtime()
 const get = async path => {
  const response = await app.fetch(path)
  assert.equal(response.status, 200, path)
  return response.json()
 }
 const post = (path, body, headers = {}) => app.fetch(path, {
  method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
 })
 const owner = async (path, body, status = 201) => {
  const response = await post(path, body)
  assert.equal(response.status, status, path)
  return response.json()
 }
 try {
  await app.signin()
  const person = await owner('/api/people', { name: 'Sam Reviewer', email: 'sam@example.test', kind: 'employee' })
  const vendor = await owner('/api/vendors', { name: 'Example Relay', criticality: 'high', data_access: 'Delivery metadata', data_types: ['personal data', 'confidential business data'] })
  const other = await owner('/api/vendors', { name: 'Example Recorder', criticality: 'low' })
  const path = `/api/vendors/${vendor.id}`, approvals = `${path}/approvals`
  const decision = { decision: 'approved', rationale: 'Original metadata approval', approver_person_id: person.id }
  const original = await owner(approvals, decision)
  assert.equal(original.reassess_by, '2027-04-11')
  const profile = { criticality: 'high', data_access: 'Delivery metadata', data_types: ['confidential business data', 'personal data'] }
  await owner(path, { ...profile, reason: 'Update the website', website: 'https://example.test' }, 200)
  assert.deepEqual((await get(path)).reassessments, [])

  await app.clock('2027-04-10T23:55:00Z')
  const change = { ...profile, reason: 'Enable relay credentials for delivery', data_types: [...profile.data_types, 'credentials'] }
  await owner(path, change, 200)
  await owner(path, change, 200)
  await owner(`/api/vendors/${other.id}`, { reason: 'Describe access before approval', data_access: 'Recordings' }, 200)
  await app.tick()
  let detail = await get(path)
  assert.equal(detail.reassessments.length, 1)
  const access = detail.reassessments[0]
  assert.equal(access.kind, 'access_changed')
  assert.equal(access.reason, change.reason)
  assert.equal(access.prior_approval_id, original.id)
  assert.equal(access.decision_id, null)

  await app.clock('2027-04-11T00:00:00Z')
  await Promise.all([app.tick(), app.tick()])
  await app.clock('2027-04-11T00:05:00Z')
  await app.tick()
  detail = await get(path)
  assert.equal(detail.approvals.length, 1)
  assert.equal(detail.reassessments.length, 2)
  const due = detail.reassessments.find(c => c.kind === 'review_due')
  assert.equal(due.prior_approval_id, original.id)
  assert.match(due.reason, /2027-04-11/)
  assert.equal(due.decision_id, null)
  assert.deepEqual((await get(`/api/vendors/${other.id}`)).reassessments, [])

  const register = await app.fetch('/app/vendors')
  assert.match(await register.text(), /2 awaiting decision/)
  const page = await app.fetch(`/app/vendors/${vendor.id}`)
  const html = await page.text()
  assert.match(html, /Reassessment cases[\s\S]+Data access changed[\s\S]+Enable relay credentials for delivery/)
  assert.match(html, new RegExp(`Prior approval[\\s\\S]+href="#approval-${original.id}"[\\s\\S]+Original metadata approval`))
  assert.match(html, /name="reassessment_id" required/)

  await owner(approvals, decision, 409)
  await owner(`/api/vendors/${other.id}/approvals`, { ...decision, reassessment_id: access.id }, 409)
  const fresh = { ...decision, rationale: 'Reviewed the credentials and their scope', reassessment_id: access.id }
  assert.equal((await post(approvals, fresh, { origin: 'https://example.test' })).status, 403)
  const attempts = await Promise.all([post(approvals, fresh), post(approvals, fresh)])
  assert.deepEqual(attempts.map(r => r.status).sort(), [201, 409])
  const first = await attempts.find(r => r.status === 201).json()
  await owner(approvals, fresh, 409)
  detail = await get(path)
  assert.equal(detail.reassessments.find(c => c.id === access.id).decision_id, first.id)
  assert.equal(detail.reassessments.find(c => c.id === due.id).decision_id, null)
  const form = new URLSearchParams({ decision: 'approved', rationale: 'Completed the recurring review', approver_person_id: person.id, reassessment_id: due.id })
  const second = await app.fetch(`/app/vendors/${vendor.id}/approvals`, { method: 'POST', headers: { origin: app.origin }, body: form })
  assert.equal(second.status, 303)
  assert.equal(second.headers.get('location'), `/app/vendors/${vendor.id}`)
  await app.clock('2027-04-11T00:10:00Z')
  await app.tick()
  detail = await get(path)
  assert.equal(detail.approvals.length, 3)
  assert.equal(detail.reassessments.length, 2)
  assert.equal(detail.reassessments.find(c => c.id === due.id).decision_id, detail.approvals[2].id)
  assert.notEqual(first.id, detail.approvals[2].id)
  assert.equal(detail.approvals[0].id, original.id)
  const notes = { ...change, data_access: 'Delivery and diagnostics metadata', reason: 'Include diagnostics metadata' }
  await owner(path, notes, 200)
  await owner(path, notes, 200)
  const cases = (await get(path)).reassessments
  assert.equal(cases.length, 3)
  assert.equal(cases[2].reason, notes.reason)
  assert.equal(cases[2].prior_approval_id, detail.approvals[2].id)
 } finally { await app.close() }
}
