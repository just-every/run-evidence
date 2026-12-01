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
  const types = ['personal data', 'confidential business data']
  const vendor = await owner('/api/vendors', { name: 'Example Relay', criticality: 'high', data_access: 'Delivery metadata', data_types: types })
  const other = await owner('/api/vendors', { name: 'Example Recorder', criticality: 'low' })
  const path = `/api/vendors/${vendor.id}`, approvals = `${path}/approvals`
  const decision = { decision: 'approved', rationale: 'Original metadata approval', approver_person_id: person.id }
  const original = await owner(approvals, decision)
  assert.equal(original.reassess_by, '2027-04-11')
  const profile = { criticality: 'high', data_access: 'Delivery metadata', data_types: ['confidential business data', 'personal data'] }
  await owner(path, { reason: 'Update the website', website: 'https://example.test' }, 200)
  assert.deepEqual((await get(path)).profile.data_types, types)
  await owner(path, { ...profile, reason: 'Update the website', website: 'https://example.test' }, 200)
  assert.deepEqual((await get(path)).reassessments, [])

  await app.clock('2027-04-10T23:55:00Z')
  const change = { ...profile, reason: 'Enable relay credentials for delivery', data_types: [...profile.data_types, 'credentials'] }
  await owner(path, change, 200)
  await owner(path, change, 200)
  await owner(`/api/vendors/${other.id}`, { reason: 'Describe access before approval', data_access: 'Recordings' }, 200)
  assert.deepEqual((await get(`/api/vendors/${other.id}`)).reassessments, [])
  const otherApproval = await owner(`/api/vendors/${other.id}/approvals`, { ...decision, reassess_by: '2027-04-11' })
  await app.tick()
  let detail = await get(path)
  assert.equal(detail.reassessments.length, 1)
  const access = detail.reassessments[0]
  assert.equal(access.kind, 'access_changed')
  assert.equal(access.reason, change.reason)
  assert.equal(access.prior_approval_id, original.id)
  assert.equal(access.decision_id, null)
  const staleRevision = detail.profile.revision
  await owner(path, { reason: 'Record the supplier website', website: 'https://example.test' }, 200)
  await owner(approvals, { ...decision, reassessment_id: access.id, profile_revision: staleRevision }, 409)

  await app.clock('2027-04-11T00:00:00Z')
  const early = await owner(approvals, { ...decision, rationale: 'Reviewed the credentials and their scope', reassessment_id: access.id })
  await Promise.all([app.tick(), app.tick()])
  await app.clock('2027-04-11T00:05:00Z')
  await app.tick()
  detail = await get(path)
  assert.equal(detail.approvals.length, 2)
  assert.equal(detail.reassessments.length, 2)
  const due = detail.reassessments.find(c => c.kind === 'review_due')
  assert.equal(due.prior_approval_id, original.id)
  assert.match(due.reason, /2027-04-11/)
  assert.equal(due.decision_id, null)
  const scheduled = (await get(`/api/vendors/${other.id}`)).reassessments
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0].kind, 'review_due')
  assert.equal(scheduled[0].prior_approval_id, otherApproval.id)
  assert.equal(scheduled[0].decision_id, null)
  const { entries } = await get('/api/audit?action=vendor.reassessment-opened')
  assert.deepEqual(entries.map(entry => entry.revision).sort(), [access.id, due.id, scheduled[0].id].sort())
  assert.equal(entries.find(entry => entry.revision === access.id).reason, change.reason)
  assert.ok(entries.filter(entry => entry.actor_kind === 'system').every(entry => entry.reason.includes('reassessment date')))

  const register = await app.fetch('/app/vendors')
  assert.match(await register.text(), /1 awaiting decision/)
  const page = await app.fetch(`/app/vendors/${vendor.id}`)
  const html = await page.text()
  assert.match(html, /Reassessment cases[\s\S]+Data access changed[\s\S]+Enable relay credentials for delivery/)
  assert.match(html, new RegExp(`Prior approval[\\s\\S]+href="#approval-${original.id}"[\\s\\S]+Original metadata approval`))
  assert.match(html, /name="reassessment_id" required/)

  await owner(approvals, decision, 409)
  await owner(`/api/vendors/${other.id}/approvals`, { ...decision, reassessment_id: access.id }, 409)
  const fresh = { ...decision, rationale: 'Completed the recurring review', reassessment_id: due.id }
  const email = 'manager@example.test'
  await owner('/api/roles/invitations', { email, display_name: 'Vendor manager' }, 202)
  const link = new URL(app.messages.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;', '&'), app.origin)
  const session = await post('/auth/confirm', { token: link.searchParams.get('token') }, { cookie: '' })
  assert.equal(session.status, 303)
  const manager = session.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  await owner('/api/roles/grants', { email, role: 'compliance_manager', scope_kind: 'business', reason: 'Manage vendor profiles' })
  const managerPage = await app.fetch(`/app/vendors/${vendor.id}`, { headers: { cookie: manager } })
  assert.equal(managerPage.status, 200)
  assert.doesNotMatch(await managerPage.text(), /name="reassessment_id"/)
  assert.equal((await post(approvals, fresh, { cookie: manager })).status, 403)
  assert.equal((await post(`${approvals}/${original.id}/condition`, { note: 'Close as manager' }, { cookie: manager })).status, 403)
  assert.equal((await post(approvals, fresh, { origin: 'https://example.test' })).status, 403)
  const formDecision = () => app.fetch(`/app/vendors/${vendor.id}/approvals`, { method: 'POST', headers: { origin: app.origin }, body: new URLSearchParams({ ...fresh, profile_revision: String(detail.profile.revision) }) })
  const attempts = await Promise.all([formDecision(), formDecision()])
  assert.deepEqual(attempts.map(r => r.status).sort(), [303, 409])
  assert.equal(attempts.find(r => r.status === 303).headers.get('location'), `/app/vendors/${vendor.id}`)
  await owner(approvals, fresh, 409)
  await app.clock('2027-04-11T00:10:00Z')
  await app.tick()
  detail = await get(path)
  assert.equal(detail.approvals.length, 3)
  assert.equal(detail.reassessments.length, 2)
  assert.equal(detail.reassessments.find(c => c.id === access.id).decision_id, early.id)
  assert.equal(detail.reassessments.find(c => c.id === due.id).decision_id, detail.approvals[2].id)
  assert.notEqual(early.id, detail.approvals[2].id)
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

export async function reassessmentBrowser(page, approver, width, capture) {
 await page.getByText('Edit profile', { exact: true }).click()
 const accessReason = `Separate support access for viewport ${width}`
 await page.getByLabel('Reason for the change').fill(accessReason)
 await page.getByLabel('Data access notes').fill(`Support access ${width}`)
 await page.getByRole('button', { name: 'Save profile' }).click()
 await page.getByRole('link', { name: 'All vendors' }).click()
 await page.getByRole('link', { name: '1 awaiting decision' }).click()
 const reassessment = page.getByRole('region', { name: 'Reassessment cases' }).getByRole('row').filter({ hasText: accessReason })
 await reassessment.getByRole('link', { name: /conditional/ }).waitFor()
 await capture('vendor-reassessment-open')
 await reassessment.getByRole('link', { name: 'Awaiting decision' }).click()
 const decisionForm = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Record a decision' }) })
 await decisionForm.getByLabel('Reassessment case').selectOption({ index: 1 })
 await decisionForm.getByLabel('Rationale').fill('Reviewed the support access separately')
 await decisionForm.getByLabel('Named approver').selectOption(approver)
 await decisionForm.getByRole('button', { name: 'Record decision' }).click()
 await reassessment.getByRole('link', { name: /approved/ }).waitFor()
 await capture('vendor-reassessment-decided')
}
