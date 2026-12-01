import assert from 'node:assert/strict'
import { runtime } from './helpers/runtime.mjs'

const base = 'https://uptime.example.test'
const readKey = 'test-uptime-read'
const requests = []
let sourceStatus = 200
let enabled = false
let visible = true
const outbound = async request => {
 const url = new URL(request.url)
 assert.equal(url.origin, base)
 assert.equal(url.pathname, '/api/v1/monitors')
 assert.equal(request.method, 'GET')
 requests.push(url.search)
 if (request.headers.get('authorization') !== 'Bearer ' + readKey) return new Response(null, { status: 401 })
 if (sourceStatus !== 200) return new Response(null, { status: sourceStatus })
 return url.searchParams.has('cursor')
  ? Response.json({ items: visible ? [{ id: 'checkout', name: 'Checkout', kind: 'http', enabled }] : [], nextCursor: null })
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
 await request('/api/inventory/production-services', undefined, 401)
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
 assert.match(await (await app.fetch('/app/inventory')).text(), /href="\/app\/inventory\/production-services"/)

 const program = await request('/api/programs', {
  name: 'Production readiness', legal_entity: 'Northstar Studio, Inc.', framework: 'soc2', report_type: 'Type II',
  audit_from: '2026-10-01', audit_to: '2026-10-31',
 })
 const inventory = '/api/inventory/production-services'
 const service = await request(inventory, { name: 'Checkout API' })
 const other = await request(inventory, { name: 'Billing worker' })
 const ready = async () => (await request('/api/programs/' + program.id)).readiness.monitoring
 const coverage = async () => Object.fromEntries((await ready()).map(row => [row.name, row.result]))
 assert.deepEqual(await coverage(), { 'Checkout API': 'fail', 'Billing worker': 'fail' })
 assert.match((await ready()).find(row => row.id === service.id).reason, /No availability monitor is mapped/)
 const mapping = { service_id: service.id, connection_id: id, monitor_id: 'checkout', action: 'map', reason: 'Checkout health on production' }
 assert.equal((await app.fetch(inventory + '/mappings', {
  method: 'POST', headers: { origin: 'https://foreign.test', 'content-type': 'application/json' }, body: JSON.stringify(mapping),
 })).status, 403)
 await request(inventory + '/mappings', { ...mapping, monitor_id: 'unseen' }, 400)
 await request(inventory + '/mappings', { ...mapping, connection_id: crypto.randomUUID() }, 400)
 const form = await app.fetch('/app/inventory/production-services/mappings', {
  method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ service_id: service.id, monitor_ref: JSON.stringify([id, 'checkout']), action: 'map', reason: mapping.reason }),
 })
 assert.equal(form.status, 303)
 const mapped = await request(inventory)
 assert.equal(mapped.mappings.length, 1)
 assert.equal(mapped.history[0].reason, mapping.reason)
 assert.match(await (await app.fetch('/app/inventory/production-services')).text(), /Current mappings.*Checkout \(disabled\)/s)
 const { id: test } = (await request('/api/tests')).tests.find(t => t.catalogue_id === 'uptime.availability')
 const observations = async () => request('/api/tests/' + test)
 assert.match((await observations()).latest.find(row => row.resource_id === service.id).reason, /No mapped availability monitor is enabled/)
 assert.deepEqual(await coverage(), { 'Checkout API': 'fail', 'Billing worker': 'fail' })

 await app.clock('2026-10-11T13:00:00Z')
 enabled = true
 await app.tick()
 assert.deepEqual(await coverage(), { 'Checkout API': 'pass', 'Billing worker': 'fail' })
 const passing = (await observations()).latest.find(row => row.resource_id === service.id)
 assert.equal(passing.result, 'pass')
 assert.equal(JSON.parse(passing.actual_json).monitor_observations[0].collection_run, (await request(path)).runs[0].id)
 const readinessPage = '/app/programs/' + program.id
 assert.match(await (await app.fetch(readinessPage)).text(), /Production availability coverage.*Checkout API.*Covered/s)

 const exported = await app.fetch('/api/archive/export')
 assert.equal(exported.status, 200)
 const archive = await exported.arrayBuffer()
 assert.equal(Buffer.from(archive).includes(readKey), false)
 const restored = await runtime({ ownerEmail: 'restore-owner@example.test', outbound })
 try {
  await restored.signin()
  await restored.clock('2026-10-11T13:10:00Z')
  const before = requests.length
  const result = await restored.fetch('/api/archive/restore', {
   method: 'POST', headers: { origin: restored.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged' }, body: archive,
  })
  assert.equal(result.status, 200, await result.clone().text())
  const restoredMapping = await (await restored.fetch(inventory)).json()
  assert.deepEqual(restoredMapping.mappings, mapped.mappings)
  const state = await (await restored.fetch('/api/programs/' + program.id)).json()
  assert.equal(state.readiness.monitoring.find(row => row.id === service.id).result, 'unknown')
  const history = await (await restored.fetch('/api/tests/' + test)).json()
  assert.ok(history.runs.some(run => run.passed === 1))
  assert.equal(requests.length, before)
 } finally { await restored.close() }

 await app.clock('2026-10-11T14:00:00Z')
 sourceStatus = 503
 assert.equal((await request(path + '/collect', {})).outcome, 'failed')
 assert.deepEqual((await request(path)).runs.map(r => r.outcome), ['failed', 'complete', 'complete'])
 assert.deepEqual(await coverage(), { 'Checkout API': 'unknown', 'Billing worker': 'fail' })
 const failed = await observations()
 assert.equal(failed.latest.find(row => row.resource_id === service.id).result, 'unknown')
 assert.ok(failed.runs.some(run => run.passed === 1))
 assert.match(await (await app.fetch(readinessPage)).text(), /Production availability coverage.*Checkout API.*Unknown.*HTTP 503/s)

 await app.clock('2026-10-11T15:00:00Z')
 sourceStatus = 200
 visible = false
 assert.equal((await request(path + '/collect', {})).outcome, 'complete')
 assert.match((await ready()).find(row => row.id === service.id).reason, /did not return this mapped monitor/)
 await request(inventory + '/mappings', { ...mapping, action: 'unmap', reason: 'Monitor scope changed' })
 assert.equal((await request(inventory)).history.at(0).mapped, false)
 assert.equal((await request(inventory)).mappings.length, 0)
 assert.deepEqual(await coverage(), { 'Checkout API': 'fail', 'Billing worker': 'fail' })
 assert.ok((await observations()).latest.some(row => row.resource_id === other.id && row.result === 'fail'))
 console.log('PASS MONITOR-001: owner-only paginated collection, reviewed mapping, and coverage from gap to pass to unknown')
} finally { await app.close() }
