import assert from 'node:assert/strict'

export async function gitFixReadOrder({ post, get, assignee, git, collect, connection }) {
 const { id } = await post('/api/tests', { name: 'At least four local branches', resourceType: 'private.git.repository', criteria: JSON.stringify([{ attribute: 'branches', op: 'min', value: 4 }]), controls: ['AC-05'], cadence: 'hourly', category: 'code' })
 const test = '/api/tests/' + id
 await collect()
 const failure = (await get(test)).latest.find(row => row.source_ref === 'private-git:' + connection)
 assert.equal(failure.result, 'fail')
 const path = '/api/remediation/' + failure.obligation
 const stale = await post(path + '/git-fix', { assignee: assignee.id })
 await collect()
 const decision = id => `${path}/git-fix/${id}/decision`
 await post(decision(stale.id), { action: 'approved', reason: 'Use the first observation.' }, 409)
 await post(decision(stale.id), { action: 'rejected', reason: 'Review the fresh observation.' }, 200)
 const request = await post(path + '/git-fix', { assignee: assignee.id })
 await post(decision(request.id), { action: 'approved', reason: 'Create the reviewed local branch.' }, 200)
 git('branch', '--', request.proposal.branch, request.proposal.head)
 await collect(request)
 assert.equal((await get(test)).latest.find(row => row.source_ref === 'private-git:' + connection).result, 'pass')
 assert.equal((await get(path)).obligation.state, 'open', 'a passing read alone cannot establish that the assignee carried out the request')
 git('branch', '-D', '--', request.proposal.branch)
 git('branch', 'unrelated')
 await post(path + '/done', { git_request: request.id, body: 'Assignee confirmed the branch was created.' }, 200)
 await post(test + '/run', {}, 200)
 assert.equal((await get(path)).obligation.state, 'awaiting verification', 'a cached pass does not verify the work')
 await collect()
 assert.equal((await get(path)).obligation.state, 'awaiting verification', 'an ordinary collector read has no exact-ref proof')
 await collect(request)
 assert.equal((await get(test)).latest.find(row => row.source_ref === 'private-git:' + connection).result, 'pass')
 const unresolved = await get(path)
 assert.equal(unresolved.obligation.state, 'open', 'a different branch can pass the count without satisfying the approved request')
 assert.equal(unresolved.git_fix.history.at(-1).body.ref_matches, false)
 git('branch', '-D', '--', 'unrelated')
 git('branch', '--', request.proposal.branch, request.proposal.head)
 await post(path + '/done', { git_request: request.id, body: 'Assignee confirmed the exact branch.' }, 200)
 await collect(request)
 const verified = await get(path)
 assert.equal(verified.obligation.state, 'verified')
 assert.equal(verified.obligation.opened_observation_id, failure.id)
 assert.deepEqual(verified.git_fix.history.filter(e => e.kind === 'git fix re-test').map(e => e.body.result), ['fail', 'pass'])
}

export async function pendingGitFix({ post, get, assignee, collect, connection }) {
 const { id } = await post('/api/tests', { name: 'At least five local branches', resourceType: 'private.git.repository', criteria: JSON.stringify([{ attribute: 'branches', op: 'min', value: 5 }]), controls: ['AC-05'], cadence: 'hourly', category: 'code' })
 await collect()
 const path = '/api/remediation/' + (await get('/api/tests/' + id)).latest.find(row => row.source_ref === 'private-git:' + connection).obligation
 const request = await post(path + '/git-fix', { assignee: assignee.id })
 await post(`${path}/git-fix/${request.id}/decision`, { action: 'approved', reason: 'Create the fifth local branch.' }, 200)
 const { git_fix } = await get(path)
 assert.equal(git_fix.can_execute, true)
 return { path, request, history: git_fix.history }
}

export async function assertGitFixRestore({ inactive, target, post }) {
 const result = await target.fetch(inactive.path)
 assert.equal(result.status, 200)
 const { git_fix } = await result.json()
 assert.deepEqual(git_fix.history, inactive.history)
 assert.equal(git_fix.can_execute, false, 'reactivating collection cannot revive an archived approval')
 assert.doesNotMatch(await (await target.fetch(inactive.path.replace('/api/', '/app/'))).text(), /git branch --/)
 await post(inactive.path + '/done', { git_request: inactive.request.id, body: 'Old approval.' }, 409, target)
 await post(`${inactive.path}/git-fix/${inactive.request.id}/decision`, { action: 'withdrawn', reason: 'The restored request is inactive.' }, 200, target)
}
