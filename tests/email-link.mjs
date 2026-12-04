// Native email-link flow through the production HTTP handler. Only the paid
// Resend edge is faked by the runtime; local dev no longer captures an outbox.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { runtime } from './helpers/runtime.mjs'
import { mailProofSignature, MAIL_PROOF_PATH, MAIL_PROOF_PROTOCOL } from '../src/modules/operator-auth/mail-proof.mjs'
const app = await runtime()
try {
 const cookie = await app.signin()
 assert.ok(cookie)
 assert.equal(app.messages.length, 1)
 const session = await app.fetch('/auth/session')
 assert.equal(session.status, 200)
 assert.equal((await session.json()).operator.email, 'owner@example.test')
 const message = app.messages[0]
 const token = new URL(message.html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;','&'), app.origin).searchParams.get('token')
 const replay = await app.fetch('/auth/confirm', {method:'POST',headers:{origin:app.origin,'content-type':'application/json'},body:JSON.stringify({token})})
 assert.equal(replay.status, 400)
 assert.equal((await app.fetch('/__dev/outbox')).status,404)
 console.log('Email-link sign-in passed: native claim, provider request, confirmation, session and replay refusal')
} finally { await app.close() }

// Exercise the installation's Managed mail configuration at the provider edge.
const {test} = await import('node:test')
test('Hosted owner sign-in uses the assigned RER mail relay', async () => {
 const relay = 'https://mail.example.test/relay'
 const origin = 'https://evidence.example.test'
 const fingerprint = randomUUID(), versionId = randomUUID()
 const sent = []
 const hosted = await runtime({origin, settings: {
  AUTH_LOCAL: 'false', MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relay,
  RER_DEPLOY_FINGERPRINT: fingerprint, RER_VERSION: {id: versionId},
 }, outbound: async request => {
  assert.equal(request.url, relay)
  assert.equal(request.method, 'POST')
  assert.ok(request.headers.get('authorization') === `Bearer ${hosted.harnessState().settings.MAIL_API_KEY}`, 'The relay receives this installation credential')
  sent.push(await request.json())
  return Response.json({messageId: '<synthetic-evidence-1@mail.example.test>'}, {status: 202})
 }})
 try {
  const post = (path, body, headers = {}) => hosted.fetch(path, {method: 'POST', headers: {origin, 'content-type': 'application/json', ...headers}, body: JSON.stringify(body)})
  const proofRequest = async () => {
   const nonce = randomBytes(32).toString('base64url'), expiresAt = Date.now() + 45_000
   const signature = await mailProofSignature(hosted.harnessState().settings.SESSION_SECRET, {origin, fingerprint, versionId, nonce, expiresAt})
   return () => post(MAIL_PROOF_PATH, {nonce, expiresAt, signature}, {'rer-mail-proof': MAIL_PROOF_PROTOCOL})
  }
  assert.equal((await post('/auth/bootstrap', {token: hosted.harnessState().settings.SETUP_TOKEN, displayName: 'Hosted owner'})).status, 303)
  const beforeConfirmation = await proofRequest()
  assert.equal((await (await beforeConfirmation()).json()).status, 'unverified')
  assert.equal(sent.length, 0)
  assert.equal((await post('/auth/magic-link', {email: 'owner@example.test'})).status, 202)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, 'owner@example.test')
  assert.equal(Object.hasOwn(sent[0], 'from'), false)
  assert.equal(Object.hasOwn(sent[0], 'installationId'), false)
  const token = new URL(sent[0].html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;', '&'), hosted.origin).searchParams.get('token')
  const confirmed = await post('/auth/confirm', {token})
  assert.equal(confirmed.status, 303)
  hosted.setCookie(confirmed.headers.getSetCookie().map(value => value.split(';')[0]).join('; '))
  const session = await hosted.fetch('/auth/session')
  assert.equal(session.status, 200)
  assert.equal((await session.json()).operator.email, 'owner@example.test')
  const proof = await proofRequest()
  const accepted = await (await proof()).json()
  assert.deepEqual([accepted.status, accepted.mode, accepted.providerMessageId], ['accepted', 'rer', '<synthetic-evidence-1@mail.example.test>'])
  assert.equal(sent[1].subject, 'Run Edit Run mail check')
  assert.equal((await proof()).status, 403)
  assert.equal(sent.length, 2)

  await hosted.setSettings({MAIL_PROVIDER: 'none'})
  const capability = await hosted.fetch(MAIL_PROOF_PATH, {method: 'HEAD'})
  assert.equal(capability.headers.get('rer-mail-proof-availability'), 'none')
  const off = await proofRequest()
  assert.equal((await (await off()).json()).status, 'none')
  assert.equal(sent.length, 2)
 } finally {await hosted.close()}
})
