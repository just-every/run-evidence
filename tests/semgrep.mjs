// VULN-001 through the installed collector CLI, owner routes, D1 and custody.
process.env.RER_SERVER_JOURNEY = '1'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runtime } from './helpers/runtime.mjs'

const app = await runtime()
const dir = await mkdtemp(join(tmpdir(), 'evidence-semgrep-'))
const checkout = join(dir, 'checkout'), rules = join(dir, 'rules.yml'), bin = join(dir, 'bin')
const label = 'Production checkout'
const python = '#!/usr/bin/env python3\n'
const markers = 'print("fixture-match")\nprint("fixture-match")\n'
const service = join(checkout, 'service')
const config = `rules:
  - id: fixture-marker
    languages: [python]
    message: Fixture message stays local
    severity: ERROR
    pattern: print("fixture-match")
    metadata:
      evidence_severity: critical
  - id: shell-marker
    languages: [bash]
    message: Fixture shell marker
    severity: WARNING
    pattern: echo marker
`
let lastPayload, receiptStatus
const server = createServer(async (req, res) => {
 try {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks)
  lastPayload = JSON.parse(body)
  const response = await app.fetch(req.url, { method: req.method, headers: {
   authorization: req.headers.authorization ?? '', 'content-type': 'application/json', cookie: '',
  }, body })
  receiptStatus = response.status
  res.writeHead(response.status).end()
 } catch {
  res.writeHead(500).end()
 }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`
const post = async (path, body, status = 201, target = app) => {
 const response = await target.fetch(path, { method: 'POST', headers: { origin: target.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
 assert.equal(response.status, status, path)
 return response.json()
}
const get = async (path, target = app) => {
 const response = await target.fetch(path)
 assert.equal(response.status, 200, path)
 return response.json()
}
const run = (issued, live = false) => new Promise((done, reject) => {
 const child = spawn(process.execPath, [
  resolve('scripts/private-collector.mjs'), '--origin', origin, '--connection', issued.id,
  '--label', label, '--repository', checkout, '--rules', rules,
 ], { env: { ...process.env, PATH: live ? process.env.PATH : bin + ':' + process.env.PATH, EVIDENCE_COLLECTOR_TOKEN: issued.token }, stdio: ['ignore', 'pipe', 'pipe'] })
 let output = ''
 child.stdout.on('data', b => output += b)
 child.stderr.on('data', b => output += b)
 child.once('error', reject)
 child.once('close', code => done({ code, output }))
})
const scanner = join(bin, 'semgrep')
const fake = async mode => writeFile(scanner, `#!/usr/bin/env node
if (Object.hasOwn(process.env, 'EVIDENCE_COLLECTOR_TOKEN')) process.exit(9)
if (['--oss-only', '--strict', '--disable-nosem', '--time'].some(flag => !process.argv.includes(flag))) process.exit(8)
if (${mode === 'interrupted'}) {
 process.stdout.write('{"results":[')
 process.kill(process.pid, 'SIGTERM')
} else {
 const hit = line => ({check_id:'fixture-marker',path:'service',start:{line},extra:{severity:'ERROR',lines:'fixture-match',message:'Fixture message stays local',metadata:{evidence_severity:'critical'}}})
 const paths = ${mode === 'excluded'} ? ['other.py'] : ['service','other.py']
 console.log(JSON.stringify({
  errors: [], results: ${mode === 'find'} ? [hit(2), hit(3)] : [],
  paths: {scanned:paths,skipped:[]},
  time: {rules:['fixture-marker','shell-marker'],targets:paths.map(path => ({path,match_times:path === 'service' && ${mode === 'wrong-rule'} ? [0,1] : [1,0]}))},
 }))
}
`, { mode: 0o700 })
const live = process.env.EVIDENCE_TEST_SEMGREP === '1'
const scan = async (issued, mode, expectedCode, expectedStatus) => {
 await fake(mode)
 await app.clock(new Date().toISOString())
 const result = await run(issued, live && ['find', 'clean', 'wrong-rule'].includes(mode))
 assert.equal(result.code, expectedCode, result.output)
 assert.equal(receiptStatus, expectedStatus)
 assert.ok(!result.output.includes(checkout))
}

try {
 await app.signin()
 await mkdir(checkout); await mkdir(bin)
 await writeFile(rules, config)
 await writeFile(service, python + markers, { mode: 0o700 })
 await writeFile(join(checkout, 'other.py'), 'print("unchanged")\n')
 assert.match(await (await app.fetch('/app/collectors/semgrep')).text(), /Semgrep Community Edition/)
 assert.equal((await app.fetch('/api/collectors', { method: 'POST', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' }, body: '{}' })).status, 403)
 await post('/api/collectors', { label, profile: 'semgrep' }, 400)
 const issued = await post('/api/collectors', { label, profile: 'semgrep', reviewed: 'yes' })
 const git = await post('/api/collectors', { label, reviewed: 'yes' })
 await scan(git, 'find', 1, 400)
 await scan(issued, 'find', 0, 201)
 const firstPayload = lastPayload
 const [first] = (await get('/api/vulnerabilities')).scanner_findings
 const detailPath = '/api/vulnerabilities/semgrep/' + first.id
 const detail = () => get(detailPath)
 assert.deepEqual([first.rule, first.path, first.line, first.severity, first.matches, first.state], ['fixture-marker', 'service', 2, 'critical', 2, 'open'])
 assert.equal(first.due_date, new Date(Date.parse(first.first_detected) + 15 * 86400000).toISOString())
 assert.ok(!/fixture-match|Fixture message stays local|other.py/.test(JSON.stringify(lastPayload)))
 const page = await (await app.fetch('/app/vulnerabilities')).text()
 assert.match(page, /Local scanner findings/)
 assert.match(page, /fixture-marker/)
 assert.match(page, /critical/)
 assert.match(page, /due [A-Za-z]+ \d+, \d{4}/)
 assert.equal((await app.fetch(detailPath, { headers: { cookie: '' } })).status, 401)

 await post('/api/remediation/sla', { category: 'vulnerability', severity: 'critical', days: '7' })
 await writeFile(service, python + 'print("fixed")\n')
 await scan(issued, 'interrupted', 1, 202)
 assert.equal((await detail()).finding.state, 'open')
 assert.equal((await get('/api/connections/' + issued.id)).runs[0].outcome, 'failed')
 await scan(issued, 'excluded', 0, 201)
 assert.equal((await detail()).finding.state, 'open')
 await writeFile(service, '#!/bin/bash\necho fixed\n')
 await scan(issued, 'wrong-rule', 0, 201)
 assert.equal(lastPayload.filesScanned, 2)
 assert.equal((await detail()).finding.state, 'open')
 await writeFile(service, python + 'print("fixed")\n')
 await writeFile(rules, config + '\n# different config\n')
 await scan(issued, 'clean', 1, 409)
 assert.equal((await detail()).finding.state, 'open')
 await writeFile(rules, config)
 await scan(issued, 'clean', 0, 201)
 assert.equal((await detail()).finding.state, 'verified')
 assert.equal((await detail()).finding.due_date, first.due_date)
 const replay = await app.fetch(`/collectors/${issued.id}/observations`, { method: 'POST', headers: { authorization: 'Bearer ' + issued.token, 'content-type': 'application/json' }, body: JSON.stringify(firstPayload) })
 assert.equal(replay.status, 409)

 await writeFile(service, python + '\n' + markers)
 await scan(issued, 'find', 0, 201)
 const reopened = await detail()
 assert.deepEqual(reopened.events.map(e => e.event), ['detected', 'verified', 'reopened'])
 assert.deepEqual([reopened.finding.id, reopened.finding.state, reopened.finding.due_date], [first.id, 'open', first.due_date])
 assert.ok(!reopened.finding.verified_at)
 assert.match(await (await app.fetch('/app/vulnerabilities/semgrep/' + first.id)).text(), /reopened/)
 const another = await post('/api/collectors', { label, profile: 'semgrep', reviewed: 'yes' })
 await scan(another, 'find', 0, 201)
 const newer = (await get('/api/vulnerabilities')).scanner_findings.find(f => f.id !== first.id)
 assert.equal(newer.sla_days, 7)
 assert.ok(newer.sla_policy_id)
 assert.equal(newer.due_date, new Date(Date.parse(newer.first_detected) + 7 * 86400000).toISOString())

 const archive = await (await app.fetch('/api/archive/export')).arrayBuffer()
 const connectionPath = '/api/connections/' + issued.id
 const originalRuns = (await get(connectionPath)).runs
 const target = await runtime({ ownerEmail: 'other@example.test', origin: 'http://127.0.0.1:8788' })
 try {
  await target.signin()
  assert.deepEqual((await get('/api/vulnerabilities', target)).scanner_findings, [])
  const response = await target.fetch('/api/archive/restore', { method: 'POST', headers: {
   origin: target.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history': 'unverified acknowledged',
  }, body: archive })
  assert.equal(response.status, 200, await response.text())
  assert.deepEqual(await get(detailPath, target), reopened)
  const restored = await get(connectionPath, target)
  assert.deepEqual(restored.runs, originalRuns)
  assert.equal(restored.connection.status, 'inactive after restore')
  assert.equal(restored.connection.api_base, target.origin)
  const observations = `/collectors/${issued.id}/observations`
  const receive = (target, token) => target.fetch(observations, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(lastPayload) })
  assert.equal((await receive(target, issued.token)).status, 401)
  const fresh = await post(`/api/collectors/${issued.id}/rotate`, {}, 200, target)
  assert.equal((await receive(app, fresh.token)).status, 401)
  assert.equal((await receive(target, fresh.token)).status, 401)
  await post('/api/archive/reauthorize', { capability: 'collections', subject: issued.id }, 200, target)
  await target.clock(new Date().toISOString())
  assert.equal((await receive(target, fresh.token)).status, 201)
 } finally {
  await target.close()
 }
 console.log('PASS VULN-001: incomplete scans preserve open findings; same-scope retests verify, recurrence reopens, and SLA and history survive custody.')
} finally {
 await new Promise(done => server.close(done))
 await app.close()
 await rm(dir, { recursive: true, force: true })
}
