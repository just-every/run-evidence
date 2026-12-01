import assert from 'node:assert/strict'

export async function gitFixReadOrder({ post, get, assignee, git, collect }) {
 const { id } = await post('/api/tests', { name: 'At least four local branches', resourceType: 'private.git.repository', criteria: JSON.stringify([{ attribute: 'branches', op: 'min', value: 4 }]), controls: ['AC-05'], cadence: 'hourly', category: 'code' })
 const test = '/api/tests/' + id
 await collect()
 const failure = (await get(test)).latest[0]
 assert.equal(failure.result, 'fail')
 const path = '/api/remediation/' + failure.obligation
 const request = await post(path + '/git-fix', { assignee: assignee.id })
 await post(`${path}/git-fix/${request.id}/decision`, { action: 'approved', reason: 'Create the reviewed local branch.' }, 200)
 git('branch', '--', request.proposal.branch, request.proposal.head)
 await collect()
 assert.equal((await get(test)).latest[0].result, 'pass')
 assert.equal((await get(path)).obligation.state, 'open', 'a passing read alone cannot establish that the assignee carried out the request')
 await post(path + '/done', { git_request: request.id, body: 'Assignee confirmed the branch was created.' }, 200)
 await post(test + '/run', {}, 200)
 assert.equal((await get(path)).obligation.state, 'awaiting verification', 'a cached pass does not verify the work')
 await collect()
 const verified = await get(path)
 assert.equal(verified.obligation.state, 'verified')
 assert.equal(verified.obligation.opened_observation_id, failure.id)
 assert.deepEqual(verified.git_fix.history.filter(e => e.kind === 'git fix re-test').map(e => e.body.result), ['pass'])
}
