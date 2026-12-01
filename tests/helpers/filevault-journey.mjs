import assert from 'node:assert/strict'

export async function fileVaultJourney({ app, post, get, v1, reader, clockNow, checkMac, lastReport }) {
 const label = 'Design team Mac', type = 'private.macos.device', profile = 'private-macos'
 const setup = await (await app.fetch('/app/collectors?profile=' + profile)).text()
 assert.match(setup, /FileVault probe/)
 assert.match(setup, /name="stale_days"[^>]*value="14"/)
 await post('/api/collectors', { profile, label }, 400)
 await post('/api/collectors', { profile, label, reviewed: 'yes', stale_days: 0 }, 400)
 const mac = await post('/api/collectors', { profile, label, reviewed: 'yes' })
 const enrolled = await app.fetch('/app/collectors', {
  method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ profile, label, reviewed: 'yes', stale_days: '1' }),
 })
 assert.equal(enrolled.status, 200)
 const instructions = await enrolled.text()
 const enrollment = instructions.match(/<code data-secret>([^<]+)<\/code>[\s\S]+--connection ([a-f0-9-]+) --label [^\n]+ --filevault/)
 assert.ok(enrollment)
 const spare = { token: enrollment[1], id: enrollment[2] }
 const path = '/connections/' + mac.id
 const detail = () => get('/api' + path)
 const render = async suffix => (await app.fetch('/app' + suffix)).text()
 const report = (payload, token = mac.token, connection = mac.id) => app.fetch(`/collectors/${connection}/observations`, {
  method: 'POST', headers: { cookie: '', authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(payload),
 })
 assert.deepEqual((await detail()).filevault, { status: 'unknown', checkedAt: null })
 assert.match(await render(path), /--filevault/)
 assert.equal((await app.fetch('/api' + path, { headers: { cookie: '' } })).status, 401)
 assert.equal((await report({}, reader.token)).status, 401)
 await post('/api' + path + '/schedule', { minutes: 15 }, 409)
 await post('/api' + path + '/collect', {}, 409)
 const test = (await post('/api/tests', { name: 'Mac laptop disk encryption', resourceType: type, criteria: JSON.stringify([{ attribute: 'filevault_enabled', op: 'equals', value: true }]), controls: ['END-01'], cadence: 'hourly', category: 'device' })).id
 const testDetail = () => get('/api/tests/' + test)
 const devices = (await (await v1(reader.token, '/v1/resources')).json()).data.filter(r => r.type === type)
 const resultFor = async connection => (await testDetail()).latest.find(o => o.resource_id === devices.find(r => r.unique_id === connection.id).id).result
 const check = async (status, output, code, result) => {
  await clockNow(app)
  const collected = await checkMac(mac.token, mac.id, output)
  assert.equal(collected.code, code)
  const checkedAt = lastReport().observedAt
  assert.deepEqual((await detail()).filevault, { status, checkedAt })
  assert.equal(await resultFor(mac), result)
  assert.match(await render('/connections'), new RegExp(`FileVault ${status}<br><small>Last check <time datetime="${checkedAt}"`))
  return checkedAt
 }
 const offAt = await check('off', 'FileVault is Off.\n', 0, 'fail')
 const off = { revision: 'private-macos/v1', outcome: 'complete', observedAt: offAt, resource: { uniqueId: label, displayName: label, attributes: { filevault_enabled: false } } }
 assert.deepEqual(lastReport(), off)
 assert.equal((await report(off, spare.token)).status, 401)
 assert.equal((await report({ ...off, revision: 'private-git/v1' })).status, 400)
 assert.equal((await report({ ...off, resource: { ...off.resource, attributes: { filevault_enabled: true, serial: 'disallowed' } } })).status, 400)
 assert.equal((await report(off)).status, 409)
 await check('on', 'FileVault is On.\n', 0, 'pass')
 assert.equal(await resultFor(spare), 'unknown')
 const replay = { ...off, observedAt: new Date().toISOString() }
 const repeated = await Promise.all([report(replay, spare.token, spare.id), report(replay, spare.token, spare.id)])
 assert.deepEqual(repeated.map(r => r.status).sort(), [201, 409])
 assert.equal(await resultFor(spare), 'fail')
 const spareDetail = () => get('/api/connections/' + spare.id)
 assert.equal((await spareDetail()).runs.length, 1)
 const unreadAt = await check('unknown', 'Unexpected status with private diagnostics', 1, 'unknown')
 assert.deepEqual(lastReport(), { revision: 'private-macos/v1', outcome: 'failed', observedAt: unreadAt, error: 'filevault_unreadable' })
 const recoveredAt = await check('on', 'FileVault is On.\n', 0, 'pass')
 const history = (await detail()).runs
 assert.deepEqual(history.map(r => [r.outcome, JSON.parse(r.coverage_json).filevault_enabled]), [
  ['complete', true], ['failed', undefined], ['complete', true], ['complete', false],
 ])
 assert.ok(/data-label="FileVault"><div class="cell">off</.test(await render(path)))
 assert.ok((await testDetail()).runs.some(r => r.failed === 1))
 const day = offAt.slice(0, 10)
 assert.match(await render(path + '/report?from=' + day + '&to=' + day), /FileVault off/)
 const exported = (await get('/api/inventory/export')).records.filter(r => r.source_type === type)
 assert.equal(new Set(exported.map(r => r.source_key)).size, 2)
 assert.ok(exported.every(r => r.kind === 'device' && r.person_id === null && r.criticality === 'unknown'))
 const byId = id => exported.find(r => r.source_ref === profile + ':' + id)
 assert.ok(byId(mac.id).source_history.some(row => JSON.parse(row.attributes_json).filevault_enabled === false))
 await post('/api/inventory/decisions', { source_key: byId(spare.id).source_key, criticality: 'low', scope: 'excluded', lifecycle: 'active', reason: 'Owner excluded this spare Mac from inventory scope' })
 assert.equal(await resultFor(spare), 'fail')
 await app.clock(new Date(Date.parse(replay.observedAt) + 86400000).toISOString())
 assert.deepEqual((await spareDetail()).filevault, { status: 'unknown', checkedAt: replay.observedAt })
 assert.equal((await detail()).filevault.status, 'on')
 assert.equal(await resultFor(spare), 'unknown')
 await app.clock(new Date(Date.parse(recoveredAt) + 14 * 86400000).toISOString())
 assert.equal(await resultFor(mac), 'unknown')
 await app.tick()
 assert.deepEqual((await detail()).filevault, { status: 'unknown', checkedAt: recoveredAt })
 assert.equal(await resultFor(mac), 'unknown')
 assert.ok(new RegExp(`FileVault status"><div class="cell">unknown</div></td><td data-label="Last check"><div class="cell"><time datetime="${recoveredAt}"`).test(await render('')))
 assert.equal((await detail()).runs.length, history.length)
 await clockNow(app)
 return mac
}
