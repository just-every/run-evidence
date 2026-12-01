import assert from 'node:assert/strict'
import { runtime } from './helpers/runtime.mjs'

const base = 'https://uptime.example.test'
const readKey = 'test-uptime-read'
const requests = []
let sourceStatus = 200
let enabled = false
const outbound = async request => {
 const url = new URL(request.url)
 assert.equal(url.origin, base)
 assert.equal(url.pathname, '/api/v1/monitors')
 assert.equal(request.method, 'GET')
 requests.push(url.search)
 if (request.headers.get('authorization') !== 'Bearer ' + readKey) return new Response(null, { status: 401 })
 if (sourceStatus !== 200) return new Response(null, { status: sourceStatus })
 return url.searchParams.has('cursor')
  ? Response.json({ items: [{ id: 'checkout', name: 'Checkout', kind: 'http', enabled }], nextCursor: null })
  : Response.json({ items: [{ id: 'billing', name: 'Billing', kind: 'tcp', enabled: true }], nextCursor: 'page-2' })
}

const app = await runtime({ outbound })
async function request(path, body, status = body ? 201 : 200) {
 const response = await app.fetch(path, body ? {
  method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
 } : {})
 const content = await response.text()
 assert.equal(response.status, status, path + ' ' + content)
 return JSON.parse(content)
}

try {
 await request('/api/connections', undefined, 401)
 await app.signin()
 assert.match(await (await app.fetch('/app/connections')).text(), /Connect Uptime/)
 await request('/api/connections', { provider: 'uptime', api_base: 'https://127.0.0.1', secret: readKey }, 400)
 assert.equal(requests.length, 0)
 await request('/api/connections', { provider: 'uptime', api_base: base, secret: 'test-denied' }, 400)
 const { id } = await request('/api/connections', { provider: 'uptime', api_base: base, secret: readKey })
 const path = '/api/connections/' + id
 assert.equal((await request(path + '/collect', {})).outcome, 'complete')
 assert.deepEqual(requests.slice(-2), ['?limit=50', '?limit=50&cursor=page-2'])
 const detail = await request(path)
 assert.doesNotMatch(JSON.stringify(detail), /test-uptime-read|secret_ciphertext|secret_iv/)
 assert.deepEqual(JSON.parse(detail.runs[0].coverage_json).monitors.map(m => [m.id, m.enabled]), [['billing', true], ['checkout', false]])
 assert.match(await (await app.fetch('/app/connections/' + id)).text(), /Checkout.*Disabled/s)
 await app.clock('2026-10-11T13:00:00Z')
 sourceStatus = 503
 assert.equal((await request(path + '/collect', {})).outcome, 'failed')
 assert.deepEqual((await request(path)).runs.map(r => r.outcome), ['failed', 'complete'])
 console.log('PASS MONITOR-001: owner-only read key, paginated GET collection and retained runs')
} finally { await app.close() }
