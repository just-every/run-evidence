import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'
import { decodeArchive } from './portable-format.mjs'

export async function restoredPolicyReview(source, revision, reviewer, drafter) {
 const exported = await source.fetch('/api/archive/export')
 assert.equal(exported.status, 200)
 const archive = Buffer.from(await exported.arrayBuffer())
 const { header, allRows } = decodeArchive(archive)
 assert.deepEqual(allRows.policy_revision_reviewers.find(r => r.revision_id === revision.revision), {
  revision_id: revision.revision, person_id: reviewer.id,
 })
 assert.equal(allRows.policy_revisions.find(r => r.id === revision.revision).drafted_by_email, drafter.email)

 const restore = (target, bytes) => target.fetch('/api/archive/restore', { method: 'POST', headers: {
  origin: target.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore',
  'x-evidence-erasure-history': 'unverified acknowledged',
 }, body: bytes })
 const post = (target, suffix, data) => target.fetch(revision.path + suffix, { method: 'POST', headers: {
  origin: target.origin, 'content-type': 'application/json',
 }, body: JSON.stringify(data) })
 const rebind = { ...revision.assign, reviewer_person_id: reviewer.id, current_reviewer_person_id: reviewer.id }

 const target = await runtime({ ownerEmail: reviewer.email, origin: 'http://127.0.0.1:8792' })
 try {
  await target.signin()
  assert.equal((await target.fetch(revision.path)).status, 404, 'the other installation starts with no access to the source draft')
  const magic = Buffer.from('EVIDENCE-ARCHIVE\n')
  const headerLength = archive.readUInt32BE(magic.length)
  delete header.tables.policy_revision_reviewers
  const newHeader = Buffer.from(JSON.stringify(header)), length = Buffer.alloc(4)
  length.writeUInt32BE(newHeader.length)
  const incomplete = Buffer.concat([magic, length, newHeader, archive.subarray(magic.length + 4 + headerLength)])
  const refused = await restore(target, incomplete)
  assert.equal(refused.status, 400)
  assert.match((await refused.json()).error, /incomplete portable archive registry/)
  const restored = await restore(target, archive)
  assert.equal(restored.status, 200, await restored.clone().text())
  const draft = await (await target.fetch(revision.path)).json()
  assert.equal(draft.reviewer.id, reviewer.id)
  assert.ok(!Object.hasOwn(draft, 'drafted_by_email'))
  assert.deepEqual((await (await target.fetch('/api/me')).json()).policy_reviews, [])
  assert.equal((await post(target, '/decision', revision.decision)).status, 403, 'the source reviewer binding stays inactive on restore')
  assert.equal((await post(target, '/reviewer', rebind)).status, 200)
  assert.deepEqual((await (await target.fetch('/api/me')).json()).policy_reviews.map(r => r.revision_id), [revision.revision])
  assert.equal((await post(target, '/decision', revision.decision)).status, 200)
 } finally { await target.close() }

 const drafterTarget = await runtime({ ownerEmail: drafter.email })
 try {
  await drafterTarget.signin()
  const restored = await restore(drafterTarget, archive)
  assert.equal(restored.status, 200, await restored.clone().text())
  const reassigned = await post(drafterTarget, '/reviewer', { ...rebind, reviewer_person_id: drafter.id })
  assert.equal(reassigned.status, 403)
  assert.match((await reassigned.json()).error, /drafter cannot review/)
 } finally { await drafterTarget.close() }
}
