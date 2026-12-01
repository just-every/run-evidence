import { resourceType } from '../collector/profile'
import { capabilityAllowed } from '../archive/capabilities'
import type { OwnerContext } from '../door'
import { requirePerson } from '../program/people'
import { parseCriteria } from '../tests/criteria'
import { CADENCE_MS, type Observation } from '../tests/storage'
import { Refusal } from '../upload'
import { requireObligation, type Obligation } from '../remedy/storage'
import { currentGitFix, gitFixEvent, gitFixKinds, gitFixState, gitFixWork, liveGitFixSource, type GitFixDecision, type GitFixProposal, type GitFixRow, type GitFixWork } from '../remedy/git-fix'

export async function branchFailure(c: OwnerContext, obligation: Obligation) {
 if (obligation.state !== 'open') return null
 const observed = await c.env.DB.prepare(`SELECT o.*,r.display_name,r.observed_at AS source_read_at,r.attributes_json,t.cadence,
  COALESCE(s.rotated_at,s.created_at) AS source_generation
  FROM observations o JOIN resources r ON r.id=o.resource_id JOIN tests t ON t.id=o.test_id
  JOIN connections s ON r.source_ref='private-git:'||s.id AND s.last_success_at=r.observed_at
  WHERE o.id=(SELECT id FROM observations WHERE test_id=? AND resource_id=? ORDER BY observed_at DESC,rowid DESC LIMIT 1)
  AND o.result='fail' AND o.source_kind='source-observed' AND o.source_ref=r.source_ref
  AND r.type=? AND r.removed_at IS NULL AND t.revision=o.revision AND t.enabled=1 AND s.status='active' AND s.collector_token_hash IS NOT NULL
  AND (s.rotated_at IS NULL OR s.rotated_at<=r.observed_at)`)
  .bind(obligation.test_id, obligation.resource_id, resourceType).first<Observation & { display_name: string; source_read_at: string; source_generation: string; attributes_json: string; cadence: keyof typeof CADENCE_MS }>()
 if (!observed || !await capabilityAllowed(c.env, 'collections', observed.source_ref.slice('private-git:'.length)) ||
  c.now.getTime() - Date.parse(observed.source_read_at) > CADENCE_MS[observed.cadence] * 1.5 + 3600000) return null
 const criteria = parseCriteria(observed.expected_json)
 const { branches, git_head, git_read_at } = JSON.parse(observed.actual_json)
 const current = JSON.parse(observed.attributes_json)
 const criterion = criteria[0]
 if (criteria.length !== 1 || criterion.attribute !== 'branches' || criterion.op !== 'min' ||
  !Number.isSafeInteger(criterion.value) || criterion.value !== branches + 1 ||
  !Number.isSafeInteger(branches) || typeof git_head !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(git_head) ||
  git_read_at !== observed.source_read_at || current.branches !== branches || current.head !== git_head) return null
 return {
  cycle: obligation.cycles, failure: observed.id, revision: observed.revision, repository: observed.display_name,
  source: observed.source_ref, source_generation: observed.source_generation, read_at: observed.source_read_at,
  head: git_head, branches, minimum: criterion.value as number,
 }
}

const stale = () => new Refusal('The failure or request changed. Reload the obligation and investigate the current read.', 409)
const matchesFailure = `EXISTS (SELECT 1 FROM obligations JOIN tests t ON t.id=obligations.test_id
 JOIN resources r ON r.id=obligations.resource_id JOIN connections s ON r.source_ref='private-git:'||s.id
 WHERE obligations.id=? AND obligations.state='open' AND obligations.cycles=? AND (${gitFixState}) IS ?
 AND t.revision=? AND t.enabled=1 AND ${liveGitFixSource} AND r.removed_at IS NULL AND r.observed_at=? AND s.last_success_at=r.observed_at
 AND json_extract(r.attributes_json,'$.head')=? AND json_extract(r.attributes_json,'$.branches')=?
 AND ?=(SELECT id FROM observations WHERE test_id=t.id AND resource_id=r.id ORDER BY observed_at DESC,rowid DESC LIMIT 1))`

async function assignee(c: OwnerContext, id: unknown) {
 const person = await requirePerson(c.env, id, 'assignee')
 if (await c.env.DB.prepare('SELECT 1 FROM people_departures WHERE person_id=?').bind(person.id).first()) throw new Refusal('Choose an active assignee.')
 return { id: person.id, name: person.name }
}

export async function prepareGitFix(c: OwnerContext, obligationId: string, person: unknown) {
 const obligation = await requireObligation(c.env, obligationId)
 const prior = await currentGitFix(c.env, obligationId)
 if (prior?.kind === gitFixKinds.prepared || prior?.kind === gitFixKinds.approved) throw new Refusal('Decide or withdraw the current request first.', 409)
 const failure = await branchFailure(c, obligation)
 if (!failure) throw new Refusal('A fresh local Git failure exactly one branch below its minimum is required. Run the collector and try again.', 409)
 const id = crypto.randomUUID(), at = c.now.toISOString()
 const proposal = { ...failure, branch: 'evidence-fix-' + id, assignee: await assignee(c, person) }
 const [saved] = await c.env.DB.batch([
  gitFixEvent(c.env, id, obligationId, gitFixKinds.prepared, c.actor, at, proposal, failure.failure, matchesFailure + ' AND NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=?)',
   obligationId, failure.cycle, prior?.id ?? null, failure.revision, failure.source_generation, failure.read_at, failure.head, failure.branches, failure.failure, proposal.assignee.id),
  fixAudit(c, id, obligationId, 'prepared', id, ''),
 ])
 if (!saved.meta.changes) throw stale()
 return { id, proposal }
}

function fixAudit(c: OwnerContext, event: string, obligation: string, action: string, revision: string, reason: string) {
 // The preceding write can lose a race; only audit a decision that was recorded.
 return c.env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason,revision)
  SELECT ?,'owner',?,?,?,?,'succeeded','',?,?,? WHERE EXISTS (SELECT 1 FROM obligation_events WHERE id=?)`)
  .bind(crypto.randomUUID(), c.actor.id, c.actor.name, 'agent.git-fix-' + action, 'obligation:' + obligation, c.now.toISOString(), reason, revision, event)
}

const nextAction = 'Carry out the approved local Git branch request and re-test the registered repository.'

async function proposedFix(c: OwnerContext, obligation: string, request: string) {
 const row = await c.env.DB.prepare('SELECT body FROM obligation_events WHERE id=? AND obligation_id=? AND kind=?')
  .bind(request, obligation, gitFixKinds.prepared).first<{ body: string }>()
 return row ? JSON.parse(row.body) as GitFixProposal : null
}

async function liveSource(c: OwnerContext, obligation: string, proposal: GitFixProposal) {
 if (!proposal.source_generation) return null
 const source = await c.env.DB.prepare(`SELECT s.id,s.last_success_at FROM obligations o JOIN resources r ON r.id=o.resource_id
  JOIN connections s ON r.source_ref='private-git:'||s.id JOIN tests t ON t.id=o.test_id
  WHERE o.id=? AND o.owner_person_id=? AND r.source_ref=? AND r.removed_at IS NULL AND ${liveGitFixSource} AND t.revision=? AND t.enabled=1
   AND NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=?)`)
  .bind(obligation, proposal.assignee.id, proposal.source, proposal.source_generation, proposal.revision, proposal.assignee.id)
  .first<{ id: string; last_success_at: string | null }>()
 return source && await capabilityAllowed(c.env, 'collections', source.id) ? source : null
}

export async function gitFixCanExecute(c: OwnerContext, obligation: Obligation, current: GitFixRow | null) {
 if (current?.kind !== gitFixKinds.approved || obligation.state === 'verified') return false
 const proposal = await proposedFix(c, obligation.id, (JSON.parse(current.body) as GitFixDecision).proposal)
 return !!proposal && !!await liveSource(c, obligation.id, proposal)
}

export async function decideGitFix(c: OwnerContext, obligationId: string, request: string, action: 'approved' | 'rejected' | 'withdrawn', reason: string) {
 const obligation = await requireObligation(c.env, obligationId), current = await currentGitFix(c.env, obligationId)
 if (!current) throw stale()
 const proposalId = current.kind === gitFixKinds.prepared ? current.id : (JSON.parse(current.body) as GitFixDecision).proposal
 if (request !== proposalId || (action === 'withdrawn' ? current.kind !== gitFixKinds.approved : current.kind !== gitFixKinds.prepared)) throw stale()
 const proposal = current.kind === gitFixKinds.prepared ? JSON.parse(current.body) as GitFixProposal : await proposedFix(c, obligationId, proposalId)
 if (!proposal) throw stale()
 const decision: GitFixDecision = { cycle: proposal.cycle, proposal: proposalId, reason }
 const id = crypto.randomUUID(), at = c.now.toISOString()
 const write = (guard: string, ...args: (string | number)[]) => gitFixEvent(c.env, id, obligationId, gitFixKinds[action], c.actor, at, decision, proposal.failure, guard, ...args)
 const statements = []
 if (action === 'approved') {
  const failure = await branchFailure(c, obligation)
  if (!failure || failure.failure !== proposal.failure || failure.source_generation !== proposal.source_generation ||
   failure.repository !== proposal.repository) throw stale()
  await assignee(c, proposal.assignee.id)
  statements.push(
   write(matchesFailure + ' AND NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=?)',
    obligationId, proposal.cycle, current.id, failure.revision, failure.source_generation, failure.read_at, failure.head, failure.branches, failure.failure, proposal.assignee.id),
   c.env.DB.prepare("UPDATE obligations SET owner_person_id=?,next_action=? WHERE id=? AND EXISTS (SELECT 1 FROM obligation_events WHERE id=?)")
    .bind(proposal.assignee.id, nextAction, obligationId, id),
  )
 } else {
  const open = action === 'withdrawn' ? " AND state<>'verified'" : ''
  statements.push(write(`EXISTS (SELECT 1 FROM obligations WHERE id=? AND (${gitFixState})=?${open})`, obligationId, current.id))
  if (action === 'withdrawn') statements.push(c.env.DB.prepare(`UPDATE obligations SET
   next_action=CASE WHEN next_action=? THEN '' ELSE next_action END,
   state=CASE WHEN state='awaiting verification' THEN 'open' ELSE state END
   WHERE id=? AND EXISTS (SELECT 1 FROM obligation_events WHERE id=?)`)
   .bind(nextAction, obligationId, id))
 }
 const [saved] = await c.env.DB.batch([...statements, fixAudit(c, id, obligationId, action, proposalId, reason)])
 if (!saved.meta.changes) throw stale()
 return { id: proposalId, state: action }
}

export async function reportGitFix(c: OwnerContext, obligation: string, request: string, note: string) {
 const approval = await currentGitFix(c.env, obligation)
 if (approval?.kind !== gitFixKinds.approved) {
  if (request) throw stale()
  return false
 }
 if (c.delegate) throw new Refusal('Owner access required.', 403)
 const { cycle, proposal } = JSON.parse(approval.body) as GitFixDecision
 if (request !== proposal) throw stale()
 if (!note) throw new Refusal('Record the outcome from the assignee before re-testing.')
 const snapshot = await proposedFix(c, obligation, proposal)
 if (!snapshot) throw stale()
 const source = await liveSource(c, obligation, snapshot)
 if (!source?.last_success_at) throw new Refusal('This request is inactive. Withdraw it and investigate a fresh read.', 409)
 const id = crypto.randomUUID(), at = c.now.toISOString()
 const work: GitFixWork = { cycle, proposal, reason: note, last_read_at: source.last_success_at }
 const [saved] = await c.env.DB.batch([
  gitFixEvent(c.env, id, obligation, gitFixKinds.reported, c.actor, at, work, approval.observation_id,
   `EXISTS (SELECT 1 FROM obligations WHERE id=? AND (${gitFixState})=?
     AND (state='open' OR (state='awaiting verification' AND (${gitFixWork}) IS NULL)))
    AND EXISTS (SELECT 1 FROM connections s WHERE s.id=? AND ${liveGitFixSource} AND s.last_success_at=?)
    AND EXISTS (SELECT 1 FROM obligations o JOIN tests t ON t.id=o.test_id WHERE o.id=? AND o.owner_person_id=? AND t.enabled=1 AND t.revision=?)
    AND NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=?)`,
   obligation, approval.id, proposal, source.id, snapshot.source_generation, source.last_success_at,
   obligation, snapshot.assignee.id, snapshot.revision, snapshot.assignee.id),
  c.env.DB.prepare(`UPDATE obligations SET state='awaiting verification' WHERE id=?
   AND EXISTS (SELECT 1 FROM obligation_events WHERE id=?)`).bind(obligation, id),
  fixAudit(c, id, obligation, 'reported', proposal, note),
 ])
 if (!saved.meta.changes) throw stale()
 return true
}
