import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const mockPowerShell = ['--experimental-test-module-mocks', '--import', fileURLToPath(new URL('./bitlocker-powershell.mjs', import.meta.url))]

export async function bitLockerJourney({ app, post, get, collect, clockNow, gitCredential, payload, withRestoredArchive }) {
 await clockNow(app)
 assert.match(await (await app.fetch('/app/connections')).text(), /Install a private Git or Windows BitLocker collector/)
 assert.match(await (await app.fetch('/app/collectors')).text(), /Enroll Windows PC/)
 await post('/api/collectors', { provider: 'private-windows', label: 'Operations laptop' }, 400)
 const device = await post('/api/collectors', { provider: 'private-windows', label: 'Operations laptop', reviewed: 'yes' })
 const neverReported = await (await app.fetch('/app/inventory')).text()
 assert.match(neverReported, /Operations laptop/)
 assert.match(neverReported, /BitLocker <span[^>]*state-due[^]*?never reported/)
 const connection = '/api/connections/' + device.id
 const devicePage = '/app/connections/' + device.id
 const reportPath = '/collectors/' + device.id + '/observations'
 const test = (await get('/api/tests')).tests.find(t => t.catalogue_id === 'private-windows.bitlocker')
 assert.equal(test.category, 'device')
 const testPath = '/api/tests/' + test.id
 const windows = (fixture, token = device.token) => collect(token, device.id, ['--windows-bitlocker'], { BITLOCKER_FIXTURE: fixture }, mockPowerShell)
 const upload = (payload, auth) => app.fetch(reportPath, { method: 'POST', headers: { cookie: '', authorization: 'Bearer ' + auth, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
 await post(connection + '/schedule', { minutes: 15 }, 409)
 await post(connection + '/collect', {}, 409)
 assert.match(await (await app.fetch(devicePage)).text(), /--windows-bitlocker/)
 if (process.platform !== 'win32') {
  const unmodified = await collect(device.token, device.id, ['--windows-bitlocker'])
  assert.equal(unmodified.code, 2)
  assert.match(unmodified.output, /on the enrolled Windows PC/)
 }
 assert.equal((await get(connection)).runs.length, 0)
 assert.equal((await windows('On', gitCredential)).code, 1, 'other collector credentials cannot report this device')
 assert.equal((await windows('Unknown')).code, 1, 'an unreadable first check enters the population')
 assert.equal((await get(testPath)).latest[0].result, 'unknown')

 assert.equal((await windows('Off')).code, 0)
 const off = payload()
 assert.deepEqual(off, { revision: 'private-windows/v1', outcome: 'complete', observedAt: off.observedAt, resource: { attributes: { protection_enabled: false } } })
 assert.equal((await upload(off, device.token)).status, 409, 'duplicate read refused')
 assert.equal((await upload({ ...off, resource: { attributes: { protection_enabled: true, drive: 'D:' } } }, device.token)).status, 400)
 const failed = (await get(testPath)).latest[0]
 assert.equal(failed.result, 'fail')
 assert.equal(failed.display_name, 'Operations laptop')
 assert.equal(failed.source_kind, 'source-observed')
 assert.ok(failed.obligation)
 assert.match(await (await app.fetch('/app/inventory')).text(), /BitLocker <span[^>]*state-overdue/)

 assert.equal((await windows('On')).code, 0)
 const on = payload()
 const recovered = await get(testPath)
 assert.equal(recovered.latest[0].result, 'pass')
 assert.equal((await get('/api/tests')).tests.find(t => t.id === test.id).status, 'passing')
 assert.equal(recovered.latest[0].resource_id, failed.resource_id)
 assert.equal((await get('/api/remediation/' + failed.obligation)).obligation.state, 'verified')
 assert.ok(recovered.runs.some(run => run.failed === 1) && recovered.runs.some(run => run.passed === 1))
 assert.match(await (await app.fetch('/app/inventory')).text(), /BitLocker <span[^>]*state-covered/)
 await clockNow(app)
 const unreadable = await windows('unreadable')
 assert.equal(unreadable.code, 1)
 assert.ok(!unreadable.output.includes('private local details'))
 assert.deepEqual(payload(), { revision: 'private-windows/v1', outcome: 'failed', observedAt: payload().observedAt, error: 'bitlocker_unreadable' })
 const result = await get(testPath)
 assert.equal(result.latest[0].result, 'unknown')
 const unknownInventory = await (await app.fetch('/app/inventory')).text()
 assert.match(unknownInventory, /BitLocker <span[^>]*state-due/)
 assert.ok(unknownInventory.includes(payload().observedAt), 'Inventory dates an unreadable check')
 const exportCsv = await (await app.fetch('/api/inventory/export?format=csv')).text()
 assert.match(exportCsv, /last_check_at/)
 assert.ok(exportCsv.includes(payload().observedAt))
 const runs = (await get(connection)).runs.slice(0, 3)
 assert.deepEqual(runs.map(run => [run.started_at, run.outcome, JSON.parse(run.coverage_json).protection_enabled]), [
  [payload().observedAt, 'failed', undefined], [on.observedAt, 'complete', true], [off.observedAt, 'complete', false],
 ])
 const page = await (await app.fetch(devicePage)).text()
 const expectedRuns = (await get(connection)).runs
 await withRestoredArchive(async target => {
  const restored = await (await target.fetch(connection)).json()
  assert.equal(restored.connection.status, 'inactive after restore')
  assert.deepEqual(restored.runs, expectedRuns)
  const restoredTest = await (await target.fetch(testPath)).json()
  assert.deepEqual(restoredTest.runs, result.runs)
  assert.equal(restoredTest.latest[0].result, 'unknown')
  assert.equal((await windows('On')).code, 1, 'restored history does not restore the credential')
  const rotated = await post('/api/collectors/' + device.id + '/rotate', {}, 200, target)
  assert.equal((await (await target.fetch(connection)).json()).connection.api_base, target.origin)
  assert.equal((await windows('On', rotated.token)).code, 1, 'a fresh credential still needs collection authorization')
  await post('/api/archive/reauthorize', { capability: 'collections', subject: device.id }, 200, target)
  assert.equal((await windows('On', rotated.token)).code, 0)
  assert.equal((await (await target.fetch(testPath)).json()).latest[0].result, 'pass')
 }, device.token)
 assert.match(page, /System-drive encryption/)
 for (const state of ['unknown', 'pass', 'fail']) assert.match(page, new RegExp('aria-hidden="true"></span>' + state + '</span>'))
 await clockNow(app); assert.equal((await windows('On')).code, 0)
 await app.clock(new Date(Date.now() + 3 * 3600000).toISOString())
 assert.match(await (await app.fetch('/app/inventory')).text(), /BitLocker <span[^>]*state-due/)
 await app.tick()
 assert.equal((await get(testPath)).latest[0].result, 'unknown')
 assert.match(await (await app.fetch(devicePage)).text(), /The last check is stale/)
 console.log('PASS DEVICE-002: enrolled Windows BitLocker checks retain dated failure, recovery and unknown results.')
}
