import assert from 'node:assert/strict'
import { restoredPolicyReview } from './policy-review-archive.mjs'

export async function namedPolicyReview(app, { ownerCookie, post, get, acceptInvitation }) {
 async function reviewer(name, role) {
  const email = name.toLowerCase().replaceAll(' ', '.') + '@northstar.test'
  const person = await post('/api/people', { name, email, kind: 'employee' })
  await post(`/api/people/${person.id}/invite`, {}, 202)
  const cookie = await acceptInvitation(email)
  app.setCookie(ownerCookie)
  const grant = await post('/api/roles/grants', { email, role, scope_kind: 'business', reason: 'Review policy drafts' })
  return { ...person, cookie, grant: grant.id }
 }
 const drafter = await reviewer('Morgan Drafter', 'compliance_manager')
 const named = await reviewer('Taylor Reviewer', 'compliance_manager')
 const successor = await reviewer('Jordan Successor', 'compliance_manager')
 const employee = (await get('/api/people')).people.find(p => p.email === 'ana@northstar.test')
 const title = 'Policy for handling confidential drafts'
 async function draft(body) {
  app.setCookie(drafter.cookie)
  const made = await post('/api/policies', { title, body })
  const path = `/api/policies/${made.policy}/revisions/${made.revision}`
  const row = await get(path)
  return { ...made, path, page: path.replace('/api/', '/app/'), decision: { decision: 'approved', body_sha256: row.body_sha256 }, assign: { reviewer_person_id: named.id, body_sha256: row.body_sha256 } }
 }
 const first = await draft('Keep confidential drafts in the company workspace.')
 const second = await draft('Review access to confidential drafts quarterly.')
 await post(first.path + '/reviewer', first.assign, 403)
 app.setCookie(ownerCookie)
 const form = await (await app.fetch(first.page)).text()
 assert.match(form, /Assign reviewer/)
 assert.match(form, new RegExp(named.id))
 assert.doesNotMatch(form, new RegExp(drafter.id))
 const crossOrigin = await app.fetch(first.path + '/reviewer', { method: 'POST', headers: {
  origin: 'https://other-company.test', 'content-type': 'application/json',
 }, body: JSON.stringify(first.assign) })
 assert.equal(crossOrigin.status, 403)
 await post(first.path + '/reviewer', { ...first.assign, reviewer_person_id: drafter.id }, 403)
 await post(first.path + '/reviewer', { ...first.assign, reviewer_person_id: employee.id }, 403)
 await post(second.path + '/reviewer', first.assign, 409)
 for (const r of [first, second]) await post(r.path + '/reviewer', r.assign, 200)
 await post(first.path + '/reviewer', { ...first.assign, reviewer_person_id: successor.id }, 409)
 await post(first.path + '/decision', first.decision, 403)
 app.setCookie(drafter.cookie)
 await post(first.path + '/decision', first.decision, 403)
 app.setCookie(successor.cookie)
 assert.deepEqual((await get('/api/me')).policy_reviews, [])
 await post(first.path + '/decision', first.decision, 403)
 assert.doesNotMatch(await (await app.fetch(first.page)).text(), /Record decision on this exact text/)
 app.setCookie(named.cookie)
 const tasks = await (await app.fetch('/me')).text()
 assert.match(tasks, /Policy drafts to review/)
 assert.ok(tasks.includes(`href="${first.page}">${title} (version 1)`))
 assert.deepEqual((await get('/api/me')).policy_reviews.map(t => t.revision_id), [first.revision, second.revision])
 assert.match(await (await app.fetch(first.page)).text(), /Record decision on this exact text/)
 await post(first.path + '/decision', second.decision, 409)
 await post(first.path + '/decision', first.decision, 200)
 assert.deepEqual((await get('/api/me')).policy_reviews.map(t => t.revision_id), [second.revision])
 app.setCookie(ownerCookie)
 await post(`/api/roles/grants/${named.grant}/revoke`, { reason: 'Leaving the company' }, 200)
 app.setCookie(named.cookie)
 assert.deepEqual((await get('/api/me')).policy_reviews, [])
 await post(second.path + '/decision', second.decision, 403)
 app.setCookie(ownerCookie)
 await post('/api/roles/grants', { email: successor.email, role: 'compliance_manager', scope_kind: 'area', scope_ref: 'personnel', reason: 'View departures' })
 await post(`/api/people/${named.id}/depart`, { reason: 'Left the company' }, 200)
 const handover = '/api/handover?person=' + named.id
 const { items } = await get(handover)
 assert.deepEqual(items.map(i => [i.kind, i.item_id, i.role, i.link]), [['policy-review', second.revision, 'reviewer', second.page]])
 const handoverPage = await (await app.fetch(handover.replace('/api/', '/app/'))).text()
 const reviewerOptions = handoverPage.match(/aria-label="New reviewer for Policy for handling confidential drafts \(version 2\)"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? ''
 assert.ok(reviewerOptions.includes(successor.id))
 assert.ok(!reviewerOptions.includes(drafter.id) && !reviewerOptions.includes(employee.id))
 const transfer = { person_id: named.id, kind: 'policy-review', item_id: second.revision, role: 'reviewer', to_person_id: successor.id, reason: 'Continue the exact draft review' }
 const change = { ...second.assign, current_reviewer_person_id: named.id, reviewer_person_id: successor.id }
 await post(second.path + '/reviewer', change, 409)
 assert.match(await (await app.fetch(second.page)).text(), /Reviewer left/)
 assert.doesNotMatch(await (await app.fetch(second.page)).text(), /Change reviewer/)
 app.setCookie(successor.cookie)
 assert.equal((await get(handover)).items.length, 1)
 await post('/api/handover/reassign', transfer, 403)
 await post(`/api/people/${named.id}/handover`, { to_person_id: successor.id, reason: transfer.reason }, 403)
 app.setCookie(ownerCookie)
 await post('/api/handover/reassign', { ...transfer, to_person_id: drafter.id }, 403)
 await post('/api/handover/reassign', transfer, 200)
 const moved = await get(handover)
 assert.deepEqual([moved.items, moved.history.map(h => [h.item_id, h.to_person_id, h.reason])], [[], [[second.revision, successor.id, transfer.reason]]])
 await restoredPolicyReview(app, second, successor, drafter)
 app.setCookie(named.cookie)
 assert.equal((await app.fetch(second.path + '/decision', { method: 'POST', headers: { origin: app.origin } })).status, 401)
 app.setCookie(successor.cookie)
 assert.deepEqual((await get('/api/me')).policy_reviews.map(t => t.revision_id), [second.revision])
 await post(second.path + '/decision', { ...second.decision, decision: 'rejected' }, 200)
 assert.deepEqual((await get('/api/me')).policy_reviews, [])
 app.setCookie(ownerCookie)
 assert.match((await get(first.path)).decided_by, /^Taylor Reviewer/)
 assert.match((await get(second.path)).decided_by, /^Jordan Successor/)
}
