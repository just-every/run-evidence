import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'

export async function restoredPolicyReview(source, revision, reviewer) {
 const exported = await source.fetch('/api/archive/export')
 assert.equal(exported.status, 200)
 const archive = await exported.arrayBuffer()
 const target = await runtime({ ownerEmail: reviewer.email })
 try {
  await target.signin()
  const restored = await target.fetch('/api/archive/restore', { method: 'POST', headers: {
   origin: target.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore',
   'x-evidence-erasure-history': 'unverified acknowledged',
  }, body: archive })
  assert.equal(restored.status, 200, await restored.clone().text())
  const draft = await (await target.fetch(revision.path)).json()
  assert.equal(draft.reviewer.id, reviewer.id)
  assert.deepEqual((await (await target.fetch('/api/me')).json()).policy_reviews, [])
  const decision = await target.fetch(revision.path + '/decision', { method: 'POST', headers: {
   origin: target.origin, 'content-type': 'application/json',
  }, body: JSON.stringify(revision.decision) })
  assert.equal(decision.status, 403, 'the source reviewer binding stays inactive on restore')
 } finally { await target.close() }
}
