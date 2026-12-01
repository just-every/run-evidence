import assert from 'node:assert/strict'

export async function diagnoseCollectionFailures({ app, github, connection, path, query, at, get, send, latest, throttled, malformed, missingRepo }) {
 github.overrides.set('/repos/northstar/web', { status: 401, body: { message: 'Expired credential' } })
 await at('2026-10-11T13:53:00Z'); await send(path + '/collect', {}, 201)
 const beforeDiagnosis = await get(path), expired = beforeDiagnosis.runs[0]
 const unknown = (await latest('github.branch-protection')).map(o => o.result)
 assert.deepEqual(unknown, ['unknown'])
 const diagnosisPath = path + '/diagnosis' + query
 const beforeReport = await get(path + '/report' + query), outboundCalls = github.requests.length
 const diagnosis = await get(diagnosisPath)
 assert.equal(diagnosis.connection.id, connection.id)
 const cited = (run, kind, asset, proposal, reason) => assert.ok(diagnosis.findings.some(f =>
  f.run?.id === run.id && f.run.connector_revision === run.connector_revision &&
  f.kind === kind && f.asset === asset && f.proposal === proposal && f.coverage === 'unknown' && reason.test(f.reason)))
 cited(expired, 'authorization', 'northstar/web', 'reconnect', /credential rejected/)
 cited(malformed, 'malformed-response', 'northstar/web', 'read-only-retry', /expected an array/)
 cited(missingRepo, 'missed-read', 'northstar/web', 'read-only-retry', /not found or access revoked/)
 const missedWindow = diagnosis.findings.find(f => f.kind === 'missed-read' && f.asset === 'northstar' &&
  f.run?.id === throttled.id && f.window && f.coverage === 'unknown' && /elapsed schedule/.test(f.reason))
 assert.deepEqual(missedWindow?.window, { from: '2026-10-11T12:50:00.000Z', to: '2026-10-11T12:55:00.000Z' })
 const beforeFirstRead = diagnosis.findings.find(f => f.window && !f.run)
 assert.equal(beforeFirstRead?.kind, 'coverage-gap', 'an unrecorded schedule cannot establish a missed read')
 assert.equal((await app.fetch(diagnosisPath, { headers: { cookie: '' } })).status, 401)
 assert.equal((await app.fetch(diagnosisPath, { headers: { origin: 'https://foreign.test' } })).status, 403)
 assert.equal((await app.fetch('/api/connections/00000000-0000-0000-0000-000000000000/diagnosis' + query)).status, 404)
 assert.equal((await app.fetch(path + '/diagnosis')).status, 400)
 const diagnosisHtml = await (await app.fetch(diagnosisPath.replace('/api/', '/app/'))).text()
 for (const label of ['Collector failure diagnosis', 'Authorization expired or unavailable', 'Malformed source response',
  'Missed or incomplete read', 'Findings for owner review', 'Coverage for the cited gaps is unknown']) assert.ok(diagnosisHtml.includes(label))
 assert.ok(diagnosisHtml.includes('#run-' + expired.id))
 const originalHtml = await (await app.fetch(path.replace('/api/', '/app/') + '/report' + query)).text()
 assert.ok(originalHtml.includes('id="run-' + expired.id + '"'))
 assert.equal(github.requests.length, outboundCalls, 'diagnosis reads retained history only')
 assert.deepEqual(await get(path), beforeDiagnosis)
 assert.deepEqual(await get(path + '/report' + query), beforeReport)
 assert.deepEqual((await latest('github.branch-protection')).map(o => o.result), unknown)
 github.overrides.clear()
 await at('2026-10-11T13:54:00Z'); await send(path + '/rotate', { token: 'synthetic-evidence-2' })
 assert.deepEqual((await latest('github.branch-protection')).map(o => o.result), unknown, 'reconnect alone cannot restore coverage')
 assert.equal((await send(path + '/collect', {}, 201)).outcome, 'complete')
 assert.deepEqual((await latest('github.branch-protection')).map(o => o.result), ['pass'])
 const recoveredDiagnosis = await get(diagnosisPath)
 assert.deepEqual(recoveredDiagnosis.findings.filter(f => !f.window), diagnosis.findings.filter(f => !f.window))
 assert.deepEqual(recoveredDiagnosis.findings.find(f => f.window?.from === missedWindow.window.from), missedWindow)
 assert.deepEqual((await get(path + '/report' + query)).attempts.slice(0, -1), beforeReport.attempts)
 return diagnosis.findings
}
