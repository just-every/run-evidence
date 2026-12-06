// Run Edit Run's app.verify_owner read (POST /api/rer/owner-claim-status) through the real Worker: refused
// without a native owner, then the exact answer Platform's claim parses once the owner has claimed, and every
// other grant refused without owner data, all without a session or Origin. Only the signing key is local.
import assert from 'node:assert/strict'
import { runtime } from './runtime.mjs'
import { step } from './step.mjs'

export async function ownerClaimStatusJourney() {
 const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
 const kid = 'business-key', issuer = 'https://business.example.test', installationId = 'evidence-installation'
 const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
 const trust = { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: await crypto.subtle.exportKey('jwk', pair.publicKey) }) }
 const app = await runtime({ settings: trust })
 const email = 'owner@example.test'
 // Signed as Platform's signRerGrant signs it.
 async function status(fields = {}, { key = pair.privateKey, authorization, method = 'POST', body = '{}' } = {}) {
  const now = Math.floor(Date.now() / 1000)
  const payload = { v: 1, iss: issuer, aud: app.origin, installationId, email, jti: crypto.randomUUID(), iat: now, exp: now + 120, action: 'owner-claim-status', ...fields }
  const data = encode({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid }) + '.' + encode(payload)
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(data))
  const response = await app.fetch('/api/rer/owner-claim-status', { method, ...(method === 'POST' ? { body } : {}), headers: {
   authorization: authorization ?? 'Bearer ' + data + '.' + Buffer.from(signature).toString('base64url'), 'content-type': 'application/json' } })
  return { status: response.status, body: await response.json(), jti: payload.jti }
 }
 try {
  await step('no native owner before the claim', async () => {
   const before = await status()
   assert.deepEqual([before.status, before.body], [409, { error: 'native_owner_unavailable' }])
  })
  await app.signin()
  await step('the claimed owner, as Platform reads it', async () => {
   const read = await status()
   assert.equal(read.status, 200, JSON.stringify(read.body))
   assert.deepEqual(Object.keys(read.body).sort(), ['appOrigin', 'challenge', 'deployment', 'email', 'importDoor', 'installationId', 'owner', 'v'])
   assert.deepEqual({ ...read.body, owner: { ...read.body.owner, id: 'owner' }, deployment: 'deployment' }, { v: 1, installationId, appOrigin: app.origin, email,
    challenge: read.jti, owner: { id: 'owner', role: 'owner', status: 'active' }, importDoor: { enabled: false }, deployment: 'deployment' })
   assert.match(read.body.owner.id, /\S/)
   assert.equal((await status()).body.owner.id, read.body.owner.id, 'the native owner is stable across reads')
  })
  await step('every other grant is refused without owner data', async () => {
   const stranger = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
   const now = Math.floor(Date.now() / 1000)
   for (const [label, refused, code] of [
    ['unsigned', await status({}, { authorization: '' }), 401],
    ['another key', await status({}, { key: stranger.privateKey }), 403],
    ['expired', await status({ iat: now - 400, exp: now - 100 }), 403],
    ['another installation', await status({ installationId: 'another-installation' }), 403],
    ['another origin', await status({ aud: 'https://another.example.test' }), 403],
    ['another owner', await status({ email: 'someone@example.test' }), 403],
    ['a door action', await status({ action: 'status' }), 403],
    ['a body', await status({}, { body: '{"owner":true}' }), 400],
    ['GET', await status({}, { method: 'GET' }), 405],
   ]) {
    assert.equal(refused.status, code, label)
    assert.deepEqual(Object.keys(refused.body), ['error'], label)
   }
  })
  await step('an unpaired deploy has no such door', async () => {
   await app.setSettings({ RER_OWNER_CLAIM_PUBLIC_KEYS: undefined })
   assert.deepEqual([(await status()).status, (await status()).body], [404, { error: 'not_found' }])
  })
  console.log('owner-claim-status: 4 public-door steps passed.')
 } finally { await app.close() }
}
