import assert from 'node:assert/strict'
import { browserBridge } from './helpers/browser-bridge.mjs'
import { runtime } from './helpers/runtime.mjs'
import { browserReadinessClient } from './helpers/readiness-fixture.mjs'

async function firstScanJourney(page, origin, capture, now, app) {
 const client = browserReadinessClient(page.context().request, origin)
 await page.goto(origin + '/app/programs')
 const form = page.getByRole('region', { name: 'Start a program' })
 const soc2 = await form.getByLabel('Framework and edition').locator('option[value^="soc2|"]').first().getAttribute('value')
 await form.getByLabel('Framework and edition').selectOption(soc2)
 await form.getByLabel('Program name').fill('Northstar first SOC 2 scan')
 await form.getByLabel('Legal entity').fill('Northstar Studio, Inc.')
 await form.getByLabel('SOC 2 report type').selectOption('Type II')
 const day = now.toISOString().slice(0, 10)
 await form.getByLabel('Audit period from').fill(day)
 await form.getByLabel('Audit period to').fill(day)
 await form.getByRole('button', { name: 'Create program' }).click()
 await page.waitForURL(/\/app\/programs\/[a-f0-9-]+$/)
 const program = new URL(page.url()).pathname, api = program.replace('/app/', '/api/')
 const scan = program + '/scan'

 const fresh = await client.post(api + '/scan', {}, 200)
 assert.equal(fresh.checks.length, 0)
 assert.equal(fresh.untestedControls.length, fresh.controlCount)
 assert.ok(fresh.missingProof.length > 0)

 const secondary = await runtime({ ownerEmail: 'owner@other-company.test' })
 try {
  await secondary.signin()
  assert.equal((await secondary.fetch(api + '/scan', { method: 'POST', headers: { origin: secondary.origin } })).status, 404)
 } finally {
  await secondary.close()
 }

 const email = 'scan-manager@example.test'
 await client.post('/api/roles/invitations', { email, display_name: 'Scan Manager' }, 202)
 const invite = new URL(app.messages.at(-1).html.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)[1].replaceAll('&amp;', '&'), app.origin)
 const confirmed = await app.fetch('/auth/confirm', { method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ token: invite.searchParams.get('token') }) })
 assert.equal(confirmed.status, 303)
 await client.post('/api/roles/grants', { email, role: 'compliance_manager', scope_kind: 'business', reason: 'Reviews program readiness' }, 201)
 const delegate = confirmed.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
 const visibleToDelegate = await app.fetch(program, { headers: { cookie: delegate } })
 assert.equal(visibleToDelegate.status, 200)
 assert.doesNotMatch(await visibleToDelegate.text(), /Run first scan/)
 for (const path of [scan, api + '/scan']) assert.equal((await app.fetch(path, { method: 'POST', headers: { cookie: delegate, origin: app.origin } })).status, 403)

 const { readiness: initial } = await client.get(api)
 const excluded = initial.requirements.find(r => r.state === 'included' && r.controls.length).controls[0]
 for (const r of initial.requirements.filter(r => r.state === 'included' && r.controls.some(c => c.id === excluded.id))) {
  await client.post(api + '/applicability', { ref: r.ref, state: 'excluded', rationale: 'The assessor confirmed this requirement is outside the engagement.' }, 200)
 }
 const { readiness } = await client.get(api)
 const controls = [...new Map(readiness.requirements.filter(r => r.state === 'included').flatMap(r => r.controls.map(c => [c.id, c]))).values()]
 assert.ok(controls.length >= 4)
 assert.ok(controls.every(c => c.id !== excluded.id))

 const grant = await client.post('/api/api-tokens', { name: 'Synthetic scan inventory', scopes: ['resource-push'], expires_at: new Date(now.getTime() + 86400000).toISOString() })
 const push = (path, body) => client.request('/v1/' + path, { method: 'PUT', headers: { cookie: '', authorization: 'Bearer ' + grant.token, 'content-type': 'application/json' }, body: JSON.stringify(body) })
 const types = ['scan_endpoints', 'scan_backups', 'scan_missing']
 for (const type of types) await push('resource-types/' + type, { schema: { fields: { encrypted: 'boolean' } } })
 await push('resources/scan_endpoints', { resources: [
  { uniqueId: 'one', displayName: 'Northstar Laptop One', attributes: { encrypted: false } },
  { uniqueId: 'two', displayName: 'Northstar Laptop Two', attributes: {} },
  { uniqueId: 'three', displayName: 'Northstar Laptop Three', attributes: { encrypted: true } },
 ] })
 await push('resources/scan_backups', { resources: [{ uniqueId: 'one', displayName: 'Northstar Backup', attributes: { encrypted: true } }] })

 const define = (name, resourceType, links) => client.post('/api/tests', { name, resourceType, controls: links.map(c => c.id), criteria: JSON.stringify([{ attribute: 'encrypted', op: 'equals', value: true }]) })
 const mixed = await define('Endpoint encryption', types[0], controls.slice(0, 2))
 const passed = await define('Backup encryption', types[1], [controls[2]])
 const empty = await define('Disaster recovery encryption', types[2], [controls[3]])
 const outside = await define('Excluded office encryption', types[0], [excluded])
 const unlinked = await define('Unlinked inventory encryption', types[0], [])

 assert.equal((await fetch(origin + api + '/scan', { method: 'POST', headers: { origin } })).status, 401)
 await client.request(api + '/scan', { method: 'POST', headers: { origin: 'https://other.example.test' } }, 403)
 const runButton = page.getByRole('button', { name: 'Run first scan', exact: true })
 await runButton.click()
 await page.waitForURL(origin + scan)
 await page.getByRole('heading', { name: 'First scan results' }).waitFor()

 const totals = page.getByRole('region', { name: 'Scan totals' })
 const assertTotal = async (id, count) => {
  assert.equal(await totals.locator(`a[href="#${id}"]`).innerText(), String(count))
  const section = page.locator(`section[aria-labelledby="${id}"]`)
  assert.equal(await section.locator('tbody tr').count(), count)
  return section
 }
 const checks = await assertTotal('scan-checks', 3)
 assert.equal(await page.locator('#scan-incomplete').count(), 0)
 const failures = await assertTotal('scan-failed', 1)
 const unavailable = await assertTotal('scan-unavailable', 2)
 const missing = controls.flatMap(c => c.evidence.filter(e => e.gap !== 'covered' && e.gap !== 'due soon'))
 const proof = await assertTotal('scan-proof', missing.length)
 const untested = await assertTotal('scan-untested', controls.length - 3)
 assert.deepEqual(await checks.getByRole('row').filter({ hasText: 'Endpoint encryption' }).getByRole('cell').allTextContents(), ['Endpoint encryption', '1', '1', '1', '0'])
 const remediation = failures.getByRole('link', { name: 'Northstar Laptop One' })
 const obligation = await remediation.getAttribute('href')
 assert.match(obligation, /^\/app\/remediation\/[a-f0-9-]+$/)
 assert.equal((await page.request.get(origin + obligation)).status(), 200)
 assert.doesNotMatch(await failures.innerText(), /Laptop Two|Disaster recovery/)
 assert.match(await unavailable.innerText(), /Northstar Laptop Two.*Encrypted was not reported/s)
 assert.match(await unavailable.innerText(), /No resources available for scan_missing/)
 assert.doesNotMatch(await unavailable.innerText(), /Northstar Laptop One/)
 assert.equal(await unavailable.locator('a[href="/app/connections"]').count(), 2)
 assert.ok(await proof.locator(`a[href="/app/requirements/${missing[0].id}"]`).isVisible())
 assert.ok(await untested.locator(`a[href="/app/controls/${controls[3].id}#control-evidence"]`).isVisible())
 await capture(page, 'first-scan')
 await page.setViewportSize({ width: 1440, height: 1000 })
 await capture(page, 'first-scan')

 let scanRun
 for (const [test, expected] of [[mixed, [3, 1, 1, 1]], [passed, [1, 1, 0, 0]], [empty, [0, 0, 0, 0]], [outside, null], [unlinked, null]]) {
  const { runs } = await client.get('/api/tests/' + test.id)
  const manual = runs.filter(r => r.trigger === 'manual')
  assert.equal(manual.length, expected ? 1 : 0, 'scan only runs each mapped check once')
  if (expected) assert.deepEqual([manual[0].population, manual[0].passed, manual[0].failed, manual[0].unknown], expected)
  if (test === mixed) scanRun = manual[0]
 }
 // A source change produces a newer result while this results page is still open.
 await push('resources/scan_endpoints', { resources: [{ uniqueId: 'one', displayName: 'Northstar Laptop One', attributes: { encrypted: true } }] })
 await failures.getByRole('link', { name: 'Endpoint encryption', exact: true }).click()
 await page.waitForURL(origin + `/app/tests/${mixed.id}#run-${scanRun.id}`)
 assert.deepEqual((await page.locator(`#run-${scanRun.id}`).locator('xpath=ancestor::tr').getByRole('cell').allTextContents()).slice(4), ['3', '1', '1', '1', '0'])

 // Fail a single storage transaction at its boundary and exercise the scan through its owner door.
 await app.db.prepare(`CREATE TRIGGER refuse_scan_check BEFORE INSERT ON test_runs
  WHEN NEW.test_id='${passed.id}' BEGIN SELECT RAISE(ABORT, 'Synthetic scan write interruption'); END`).run()
 await page.goto(origin + program)
 await page.getByRole('button', { name: 'Run first scan', exact: true }).click()
 await page.waitForURL(origin + scan)
 await assertTotal('scan-checks', 2)
 await assertTotal('scan-failed', 0)
 const interrupted = await assertTotal('scan-incomplete', 1)
 assert.equal(await interrupted.getByRole('link', { name: 'Backup encryption' }).getAttribute('href'), `/app/tests/${passed.id}#test-facts`)
 assert.match(await page.locator('section[aria-labelledby="scan-untested"]').getByRole('row').filter({ hasText: controls[2].name }).innerText(), /A check did not complete/)
 assert.equal((await client.get('/api/tests/' + passed.id)).runs.filter(r => r.trigger === 'manual').length, 1)
}

const now = new Date()
const app = await runtime({ settings: { HARNESS_NOW: now.toISOString() } })
let bridge
try {
 const cookie = await app.signin()
 app.setCookie('')
 bridge = await browserBridge(app, 'first-scan')
 const context = await bridge.context(390, cookie), page = await context.newPage(), errors = []
 page.on('pageerror', error => errors.push(error.message))
 await firstScanJourney(page, bridge.origin, bridge.capture, now, app)
 assert.deepEqual(errors, [])
 console.log('PASS READINESS-001 first scan: scoped runs, reconciled results, and next steps at 390 and 1440.')
} finally {
 await bridge?.close()
 await app.close()
}
