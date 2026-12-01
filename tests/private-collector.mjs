// CONNECT-001 through installed CLI + production HTTP/D1/R2. The private source
// is an actual local Git repository; only the mail network edge is faked.
process.env.RER_SERVER_JOURNEY = '1'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runtime } from './helpers/runtime.mjs'
import { assertGitFixRestore, gitFixReadOrder, pendingGitFix } from './helpers/git-fix-read-order.mjs'
const app = await runtime(), dir = await mkdtemp(join(tmpdir(), 'evidence-private-source-')), repo = join(dir, 'service')
let receiver = app, passed = 0, issued, reader, supported, unsupported, lastPayload, gitObligation, gitFailure, gitProof, assignee
const server = createServer(async (req, res) => {
 try {
  const chunks = []; for await (const chunk of req) chunks.push(chunk)
  const body = Buffer.concat(chunks)
  lastPayload = body.length ? JSON.parse(body) : null
  const response = await receiver.fetch(req.url, { method: req.method, headers: { authorization: req.headers.authorization ?? '', 'content-type': req.headers['content-type'] ?? '', host: new URL(receiver.origin).host }, body })
  res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()))
 } catch { res.writeHead(500); res.end() }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const origin = `http://127.0.0.1:${server.address().port}`
const git = (...args) => execFileSync(args[0]==='commit'?'env':'git', args[0]==='commit'?['GIT_AUTHOR_NAME=Run Edit Run fleet','GIT_AUTHOR_EMAIL=' + ['fleet', 'runeditrun.com'].join('@'),'GIT_COMMITTER_NAME=Run Edit Run fleet','GIT_COMMITTER_EMAIL=' + ['fleet', 'runeditrun.com'].join('@'),'git',...args]:args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const post = async (path, body, expected = 201, target = app) => {
 const r = await target.fetch(path, { method: 'POST', headers: { origin: target.origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
 assert.equal(r.status, expected, path + ': ' + await r.clone().text()); return r.json()
}
const get = async path => { const r = await app.fetch(path); assert.equal(r.status, 200); return r.json() }
const v1 = (token, path, init = {}) => app.fetch(path, { ...init, headers: { cookie: '', authorization: 'Bearer ' + token, 'content-type': 'application/json' } })
const resource = async () => (await (await v1(reader.token, '/v1/resources')).json()).data.filter(r => r.type === 'private.git.repository')
const cli = async (token, repository = repo, connection = issued.id, label = 'Production service', flags = []) => new Promise((done, fail) => {
 const p = spawn(process.execPath, [resolve('scripts/private-collector.mjs'), '--origin', origin, '--connection', connection, '--label', label, '--repository', repository, ...flags], { env: { ...process.env, EVIDENCE_COLLECTOR_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] })
 let output = ''; p.stdout.on('data', b => output += b); p.stderr.on('data', b => output += b); p.once('error', fail); p.once('close', code => done({ code, output }))
})
const clockNow = target => target.clock(new Date().toISOString())
const collect = async request => {
 await clockNow(app)
 const flags = request ? ['--verify-request', `${request.id}:${request.proposal.head}`] : []
 assert.equal((await cli(issued.token, repo, issued.id, 'Production service', flags)).code, 0)
}
const scenario = async (name, fn) => { await fn(); console.log('PASS CONNECT-001: ' + name); passed++ }
let sdkRecordPath
try {
 await app.signin(); await clockNow(app)
 await scenario('owner reviews the private collector, installs it against real Git, reconciles its exact reads and sees unsupported checks as unknown', async () => {
  await post('/api/collectors', { label: 'Production service' }, 400)
  assert.equal((await app.fetch('/api/collectors', { method: 'POST', headers: { origin: app.origin, cookie: '', 'content-type': 'application/json' }, body: '{}' })).status, 401)
  issued = await post('/api/collectors', { label: 'Production service', reviewed: 'yes' })
  // COLLECTION-001: a push collector keeps its independently owned local schedule.
  await post(`/api/connections/${issued.id}/schedule`, { minutes: 15 }, 409)
  assert.equal(JSON.parse((await get('/api/connections/' + issued.id)).connection.config_json).collection_minutes, undefined)
  reader = await post('/api/api-tokens', { name: 'Read collector inventory', scopes: ['read', 'resource-push'], expires_at: new Date(Date.now() + 86400000).toISOString() })
  await new Promise((done, fail) => { const p = spawn('git', ['init', '--initial-branch=main', repo], { stdio: 'ignore' }); p.once('error', fail); p.once('close', n => n === 0 ? done() : fail(Error('git init failed'))) })
  git('config', 'user.name', 'Run Edit Run fleet'); git('config', 'user.email', ['fleet', 'runeditrun.com'].join('@'))
  await writeFile(join(repo, 'service.txt'), 'Private application contents never leave Git.\n')
  git('add', 'service.txt'); git('commit', '-m', 'Private source initialization'); git('branch', 'release')
  const head = git('rev-parse', 'HEAD'), before = await readFile(join(repo, '.git', 'HEAD'))
  supported = (await post('/api/tests', { name: 'Private repository has release branches', resourceType: 'private.git.repository', criteria: JSON.stringify([{ attribute: 'branches', op: 'min', value: 2 }]), controls: ['AC-05'], cadence: 'hourly', category: 'code' })).id
  unsupported = (await post('/api/tests', { name: 'Hosted review policy', resourceType: 'private.git.repository', criteria: JSON.stringify([{ attribute: 'branch_protection', op: 'equals', value: true }]), controls: ['AC-05'], cadence: 'hourly', category: 'code' })).id
  await clockNow(app); assert.equal((await cli(issued.token)).code, 0)
  const rows = await resource(); assert.equal(rows.length, 1)
  assert.equal(rows[0].source_kind, 'source-observed')
  assert.deepEqual(JSON.parse(rows[0].attributes_json), { bare: false, branches: 2, head, heads: 1, latest_commit_at: git('show', '--no-patch', '--format=%cI', 'HEAD') })
  assert.equal(rows[0].unique_id, issued.id)
  assert.equal((await get('/api/tests/' + supported)).latest[0].result, 'pass')
  assert.equal((await get('/api/tests/' + unsupported)).latest[0].result, 'unknown')
  assert.deepEqual(await readFile(join(repo, '.git', 'HEAD')), before)
  assert.equal(git('status', '--porcelain'), '')
  assert.ok(!JSON.stringify(lastPayload).includes('Private application contents') && !JSON.stringify(lastPayload).includes(repo))
  const detail = await get('/api/connections/' + issued.id)
  assert.equal(detail.runs[0].outcome, 'complete'); assert.ok(JSON.parse(detail.runs[0].coverage_json).unsupported)
  assert.ok(!JSON.stringify(detail).includes(issued.token)); assert.ok(!JSON.stringify(detail).includes('collector_token_hash'))
  assert.match(await (await app.fetch('/app/connections/' + issued.id)).text(), /Hosted branch protection/)
  const malformed = { ...lastPayload, resource: { ...lastPayload.resource, attributes: { ...lastPayload.resource.attributes, file_contents: 'disallowed' } } }
  assert.equal((await app.fetch(`/collectors/${issued.id}/observations`, { method: 'POST', headers: { authorization: 'Bearer ' + issued.token, 'content-type': 'application/json' }, body: JSON.stringify(malformed) })).status, 400)
  assert.equal((await v1(reader.token, '/v1/resources/private.git.repository', { method: 'PUT', body: JSON.stringify({ resources: [] }) })).status, 400)
  await clockNow(app)
  const failed = await cli(issued.token, join(dir, 'unreadable'))
  assert.equal(failed.code, 1); assert.ok(!failed.output.includes(repo))
  assert.equal((await get('/api/tests/' + supported)).latest[0].result, 'unknown')
  assert.equal((await resource()).length, 1)
  const failure = (await get('/api/connections/' + issued.id)).runs[0]
  assert.equal(failure.outcome, 'failed')
  const day = failure.started_at.slice(0, 10), diagnosisPath = '/api/connections/' + issued.id + '/diagnosis?from=' + day + '&to=' + day
  const diagnosis = await get(diagnosisPath)
  assert.deepEqual(diagnosis.findings.map(f => [f.run?.id, f.kind, f.asset, f.coverage, f.proposal]),
   [[failure.id, 'missed-read', 'Production service', 'unknown', 'read-only-retry']])
  assert.match(await (await app.fetch(diagnosisPath.replace('/api/', '/app/'))).text(), /scheduler on the collector computer/)
  assert.equal(JSON.parse((await get('/api/connections/'+issued.id)).runs[0].coverage_json).received_at,app.harnessState().settings.HARNESS_NOW,'a private-source clock never overwrites the server receipt clock')
  await clockNow(app); assert.equal((await cli(issued.token)).code, 0)
  const recovered = await get('/api/tests/' + supported)
  assert.equal(recovered.latest[0].result, 'pass'); assert.ok(recovered.runs.some(r => r.unknown === 1))
  assert.deepEqual(await get(diagnosisPath), diagnosis)
 })
 await scenario('AI-001: opt-in committed SDKs are pending review, retire after removal, and keep their manifest citation', async () => {
  assert.match(await (await app.fetch('/app/collectors')).text(), /name="scan_ai_sdks"/)
  const label = 'AI service', flags = ['--scan-ai-sdks']
  const collector = await post('/api/collectors', { label, reviewed: 'yes', scan_ai_sdks: 'yes' })
  assert.match(await (await app.fetch('/app/connections/' + collector.id)).text(), /--scan-ai-sdks/)
  const collect = async () => { await clockNow(app); return cli(collector.token, repo, collector.id, label, flags) }
  const inventory = async () => (await get('/api/inventory')).records.filter(r => r.source_type === 'private.git.ai-sdk')
  const commitManifest = async contents => {
   await writeFile(join(repo, 'package.json'), contents)
   git('add', 'package.json'); git('commit', '-m', 'Update test repository manifest')
   return git('rev-parse', 'HEAD')
  }
  assert.equal((await collect()).code, 0, 'a missing committed manifest yields an empty scan')
  assert.deepEqual(await inventory(), [])
  const added = await commitManifest(JSON.stringify({ dependencies: { openai: 'private-dependency-version', react: '1.0.0' }, devDependencies: { openai: 'other-version' }, scripts: { prepare: 'private-script' } }))
  await writeFile(join(repo, 'package.json'), JSON.stringify({ dependencies: { langchain: '1.0.0' } }))
  assert.equal((await cli(issued.token, repo, issued.id, 'Production service', flags)).code, 1, 'metadata-only connection refuses scans')
  assert.equal((await cli(collector.token, repo, collector.id, label)).code, 1, 'opted-in profile requires a scan result')
  assert.equal((await collect()).code, 0)
  const discovered = await inventory()
  assert.deepEqual(discovered.map(r => [r.name, r.review_state, r.latest, r.attributes]), [['openai', 'pending-review', true, { manifest_path: 'package.json', commit: added }]])
  assert.deepEqual(lastPayload.aiSdkScan, { packages: ['openai'] })
  const discoveredReport = lastPayload
  assert.ok(!/private-dependency-version|private-script|langchain|react/.test(JSON.stringify(lastPayload)))
  assert.equal((await app.fetch('/api/inventory', { headers: { cookie: '' } })).status, 401)
  const activePage = await (await app.fetch('/app/inventory')).text()
  assert.match(activePage, /Current AI SDK discoveries/); assert.match(activePage, /Pending review/)
  assert.ok(activePage.includes('package.json') && activePage.includes(added))
  const [sdk] = discovered
  sdkRecordPath = '/inventory/record?source_key=' + encodeURIComponent(sdk.source_key)
  const finding = await (await app.fetch('/app' + sdkRecordPath)).text()
  assert.ok(finding.includes('Pending review') && finding.includes(added))
  await commitManifest('{invalid json'); assert.equal((await collect()).code, 1)
  assert.equal((await get('/api/connections/' + collector.id)).runs[0].outcome, 'partial')
  assert.deepEqual((await inventory()).map(r => [r.name, r.collection_state, r.latest]), [['openai', 'unread', true]])
  const removed = await commitManifest(JSON.stringify({ dependencies: { react: '1.0.0' } }))
  assert.equal((await collect()).code, 0)
  assert.deepEqual((await inventory()).filter(r => r.latest), [])
  const record = (await get('/api' + sdkRecordPath)).record
  assert.equal(record.collection_state, 'removed')
  assert.deepEqual(record.source_history.map(v => [v.change, JSON.parse(v.attributes_json).commit]), [['created', added], ['removed', added]])
  const run = (await get('/api/connections/' + collector.id)).runs[0]
  assert.deepEqual(JSON.parse(run.coverage_json).ai_sdk_scan, { manifest_path: 'package.json', commit: removed, count: 0 })
  const replay = await app.fetch(`/collectors/${collector.id}/observations`, { method: 'POST', headers: { authorization: 'Bearer ' + collector.token, 'content-type': 'application/json' }, body: JSON.stringify(discoveredReport) })
  assert.equal(replay.status, 409)
  assert.deepEqual((await inventory()).filter(r => r.latest), [])
  const retiredPage = await (await app.fetch('/app/inventory')).text()
  assert.doesNotMatch(retiredPage, /Pending review/)
  assert.match(retiredPage, /Removed AI SDKs/); assert.ok(retiredPage.includes(added))
 })
 await scenario('AGENT-003 / only the owner issues the exact branch request and a fresh qualifying re-test verifies it', async () => {
  assignee = await post('/api/people', { name: 'Alex Chen', email: 'alex@example.test', kind: 'employee' })
  const { id: test } = await post('/api/tests', { name: 'At least three local branches', resourceType: 'private.git.repository', criteria: JSON.stringify([{ attribute: 'branches', op: 'min', value: 3 }]), controls: ['AC-05'], cadence: 'hourly', category: 'code' })
  await clockNow(app); assert.equal((await cli(issued.token)).code, 0)
  const initial = (await get('/api/tests/' + test)).latest[0]
  assert.equal(initial.result, 'fail')
  gitObligation = initial.obligation
  gitFailure = initial.id
  const path = '/api/remediation/' + gitObligation, page = '/app/remediation/' + gitObligation
  const html = async () => (await app.fetch(page)).text()
  const refs = git('for-each-ref', '--format=%(refname)', 'refs/heads/')
  assert.match(await html(), /Found 2 local branches\. Requires at least 3\./)
  assert.match(await html(), /Investigate Git drift/)
  const rejected = await post(path + '/git-fix', { assignee: assignee.id })
  assert.equal(rejected.proposal.head, git('rev-parse', 'HEAD'))
  assert.match(await html(), /Approve exact branch request/)
  assert.doesNotMatch(await html(), /git branch --/)
  const decision = id => path + '/git-fix/' + id + '/decision'
  const approve = { action: 'approved', reason: 'Create the proposed local branch.' }
  await post(decision(rejected.id), { action: 'rejected', reason: 'Confirm the local owner first.' }, 200)
  await post(decision(rejected.id), approve, 409)
  assert.equal((await get(path)).obligation.owner_person_id, null)
  assert.equal(git('for-each-ref', '--format=%(refname)', 'refs/heads/'), refs)
  assert.doesNotMatch(await html(), /git branch --/)

  const approved = await post(path + '/git-fix', { assignee: assignee.id })
  assert.notEqual(approved.id, rejected.id)
  const write = { method: 'POST', body: JSON.stringify(approve) }
  const headers = { origin: app.origin, 'content-type': 'application/json' }
  assert.equal((await app.fetch(decision(approved.id), { ...write, headers: { ...headers, cookie: '', authorization: 'Bearer ' + issued.token } })).status, 403)
  assert.equal((await app.fetch(decision(approved.id), { ...write, headers: { ...headers, origin: 'https://elsewhere.example.test' } })).status, 403)
  const form = await app.fetch(page + '/git-fix/' + approved.id + '/decision', {
   method: 'POST', headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(approve),
  })
  assert.equal(form.status, 303)
  assert.equal(form.headers.get('location'), page + '#git-fix')
  await post(decision(approved.id), approve, 409)
  assert.equal((await get(path)).obligation.owner_person_id, assignee.id)
  assert.ok((await html()).includes(`git branch -- ${approved.proposal.branch} ${approved.proposal.head}`))
  assert.equal(git('for-each-ref', '--format=%(refname)', 'refs/heads/'), refs)
  await post(path + '/done', { body: 'Assignee asked to re-test.' }, 409)
  await post(path + '/done', { git_request: approved.id, body: 'Assignee asked to re-test.' }, 200)
  await post('/api/tests/' + test + '/run', {}, 200)
  assert.equal((await get(path)).obligation.state, 'awaiting verification', 'cached evaluation is not the re-test')
  await collect(approved)
  const failed = await get(path)
  assert.equal(failed.obligation.state, 'open')
  assert.equal(failed.obligation.verified_observation_id, null)
  assert.deepEqual(failed.git_fix.history.filter(e => e.kind === 'git fix re-test').map(e => e.body.result), ['fail'])
  assert.ok(failed.events.some(e => e.kind === 'retest failed' && e.observation_id))
  assert.equal(failed.git_fix.history.filter(e => e.kind === 'git fix approved').length, 1)
  assert.ok(failed.git_fix.history.some(e => e.kind === 'git fix rejected' && e.body.proposal === rejected.id))

  git('branch', '--', approved.proposal.branch, approved.proposal.head)
  assert.equal(git('rev-parse', 'refs/heads/' + approved.proposal.branch), approved.proposal.head)
  await post(path + '/done', { git_request: approved.id, body: 'Assignee created the approved ref at the reviewed commit locally.' }, 200)
  await collect(approved)
  const verified = await get(path)
  assert.equal(verified.obligation.state, 'verified')
  assert.equal(verified.obligation.opened_observation_id, gitFailure)
  const proof = verified.git_fix.history.filter(e => e.kind === 'git fix re-test')
  assert.deepEqual(proof.map(e => e.body.result), ['fail', 'pass'])
  assert.equal(proof[1].body.work, verified.git_fix.history.filter(e => e.kind === 'git fix reported').at(-1).id)
  gitProof = proof[1].observation_id
  assert.equal(verified.obligation.verified_observation_id, gitProof)
  assert.ok(verified.events.some(e => e.kind === 'verified' && e.observation_id === gitProof))
  assert.deepEqual([proof[1].body.proposal, lastPayload.verification], [approved.id, { request: approved.id, commit: approved.proposal.head, matches: true }])
  assert.equal(proof[1].body.collection, (await get('/api/connections/' + issued.id)).runs[0].id)
  assert.match(await html(), /Re-test result/)
  assert.ok((await html()).includes(gitFailure))
  assert.doesNotMatch(await html(), /git branch --/)
  await gitFixReadOrder({ post, get, assignee, git, collect })
 })
 await scenario('PORTABLE-001 / credentials bind one installation and connection, rotate/revoke immediately, stay secret in custody, and missed reads become stale without invented observations', async () => {
  const second = await post('/api/collectors', { label: 'Second private service', reviewed: 'yes' })
  assert.equal((await cli(issued.token, repo, second.id, 'Second private service')).code, 1)
  const rotated = await post(`/api/collectors/${issued.id}/rotate`, {}, 200)
  assert.equal((await cli(issued.token)).code, 1)
  issued = rotated; await clockNow(app); assert.equal((await cli(issued.token)).code, 0)
  await post(`/api/connections/${issued.id}/revoke`, {}, 200)
  assert.equal((await cli(issued.token)).code, 1)
  issued = await post(`/api/collectors/${issued.id}/rotate`, {}, 200)
  await clockNow(app); assert.equal((await cli(issued.token)).code, 0)
  const inactive = await pendingGitFix({ post, get, assignee, collect })
  const raw = new Uint8Array(await (await app.fetch('/api/archive/export')).arrayBuffer())
  const retained = new TextDecoder().decode(raw)
  assert.ok(!retained.includes(issued.token) && !retained.includes('collector_token_hash'))
  const target = await runtime({ origin: 'http://127.0.0.1:8792', ownerEmail: 'other-owner@example.test' })
  try {
   await target.signin(); await clockNow(target)
   assert.equal((await target.fetch(inactive.path)).status, 404)
   const restored = await target.fetch('/api/archive/restore', { method: 'POST', headers: { origin: target.origin, 'content-type': 'application/octet-stream', 'x-evidence-confirm': 'restore', 'x-evidence-erasure-history':'unverified acknowledged' }, body: raw })
   assert.equal(restored.status, 200, await restored.clone().text())
   const fix = await (await target.fetch('/api/remediation/' + gitObligation)).json()
   assert.deepEqual([fix.obligation.opened_observation_id, fix.obligation.verified_observation_id], [gitFailure, gitProof])
   assert.deepEqual(fix.git_fix.history, (await get('/api/remediation/' + gitObligation)).git_fix.history)
   receiver = target
   assert.equal((await cli(issued.token)).code, 1)
   const state = await (await target.fetch('/api/connections/' + issued.id)).json()
   assert.equal(state.connection.status, 'inactive after restore')
   assert.deepEqual((await (await target.fetch('/api' + sdkRecordPath)).json()).record.source_history, (await get('/api' + sdkRecordPath)).record.source_history)
   const fresh = await post(`/api/collectors/${issued.id}/rotate`, {}, 200, target)
   await clockNow(target); assert.equal((await cli(fresh.token)).code, 1, 'PORTABLE-001 fresh credentials still require explicit collection reauthorization')
   await post('/api/archive/reauthorize', { capability: 'collections', subject: issued.id }, 200, target)
   assert.equal((await cli(fresh.token)).code, 0)
   await assertGitFixRestore({ inactive, target, post })
  } finally { receiver = app; await target.close() }
  const before = (await get('/api/connections/' + issued.id)).runs.length
  await app.clock(new Date(Date.now() + 3 * 3600000).toISOString()); await app.tick()
  assert.equal((await get('/api/tests/' + supported)).latest[0].result, 'unknown')
  assert.equal((await get('/api/connections/' + issued.id)).runs.length, before)
  assert.ok((await get('/api/tests/' + supported)).runs.some(r => r.passed === 1))
 })
 console.log(`${passed} CONNECT-001 installed collector public-door scenarios passed.`)
} finally { await new Promise(done => server.close(done)); await app.close(); await rm(dir, { recursive: true, force: true }) }
