import type { Bindings } from '../../auth.server'
import { currentReviewer } from '../authz/reviewers'
import { auditStatement, type Actor } from '../door'
import { Refusal } from '../upload'
import type { Person } from '../program/people'

type Reviewer = Person & { operator_id: string; display_name: string }
export type DraftedBy = { drafted_by_id: string | null; drafted_by_email: string | null; drafted_by: string }
const reviewerAccount = 'people p JOIN oa_operators o ON o.email=p.email'
const reviewerFields = 'p.id,p.name,p.email,p.kind,p.created_at,o.id AS operator_id,o.display_name'
const assignment = 'policy_revision_reviewers a'

export function isDrafter(draft: DraftedBy, operatorId: string, name: string, email: string) {
 if (draft.drafted_by_email) return draft.drafted_by_id === operatorId || draft.drafted_by_email === email.toLowerCase()
 if (draft.drafted_by_id === operatorId) return true
 // Revisions written before operator attribution recorded only the display name.
 return draft.drafted_by === name || draft.drafted_by.startsWith(name + ' (')
}
export const eligibleReviewers = (reviewers: Reviewer[], draft: DraftedBy) =>
 reviewers.filter(p => !isDrafter(draft, p.operator_id, p.display_name, p.email))
export const availableReviewers = async (env: Bindings) => (await env.DB.prepare(
 `SELECT ${reviewerFields} FROM ${reviewerAccount} WHERE ${currentReviewer} ORDER BY p.name,p.id`
).all<Reviewer>()).results
export const policyReviewer = (env: Bindings, revision: string) => env.DB.prepare(
 `SELECT p.id,p.name,a.operator_id,EXISTS(SELECT 1 FROM people_departures d WHERE d.person_id=p.id) AS departed
 FROM ${assignment} JOIN people p ON p.id=a.person_id WHERE a.revision_id=?`
).bind(revision).first<{ id: string; name: string; operator_id: string | null; departed: number }>()

const liveAssignment = `FROM ${reviewerAccount} JOIN ${assignment} ON p.id=a.person_id AND o.id=a.operator_id
 WHERE a.revision_id=r.id AND a.operator_id=? AND ${currentReviewer}`
export const livePolicyReview = `EXISTS(SELECT 1 ${liveAssignment})`
export const canReviewPolicy = (env: Bindings, revision: string, operatorId: string) => env.DB.prepare(
 `SELECT 1 FROM policy_revisions r WHERE r.id=? AND r.status='draft' AND ${livePolicyReview}`
).bind(revision, operatorId).first()
export const pendingPolicyReviews = async (env: Bindings, operatorId: string) => (await env.DB.prepare(
 `SELECT r.id AS revision_id,r.policy_id,r.version,po.title FROM policy_revisions r JOIN policies po ON po.id=r.policy_id
 WHERE r.status='draft' AND ${livePolicyReview} ORDER BY po.title,r.version`
).bind(operatorId).all<{ revision_id: string; policy_id: string; version: number; title: string }>()).results

// SQLite checks the same state that the write uses. A stale decision or
// reassignment rolls back the entire batch, including its audit and handover.
export const reviewGuard = (env: Bindings, condition: string, ...values: (string | null)[]) =>
 env.DB.prepare(`INSERT INTO policy_review_guard VALUES(1,CASE WHEN ${condition} THEN 1 ELSE 0 END)`).bind(...values)
export const clearReviewGuard = (env: Bindings) => env.DB.prepare('DELETE FROM policy_review_guard WHERE singleton=1')
export async function commitPolicyReview(env: Bindings, statements: D1PreparedStatement[]) {
 try { await env.DB.batch(statements) }
 catch (error) {
  if (String(error).includes('policy_review_current')) throw new Refusal('The draft or reviewer changed. Reload the revision and try again.', 409)
  throw error
 }
}
export async function assignReviewerStatements(env: Bindings, actor: Actor, draft: DraftedBy & { id: string; version: number; body_sha256: string; status: string }, personId: string, previous: string | null, now: Date, handover = false) {
 if (draft.status !== 'draft') throw new Refusal('Only a draft revision can be assigned for review.', 409)
 const to = await env.DB.prepare(`SELECT ${reviewerFields} FROM ${reviewerAccount} WHERE p.id=? AND ${currentReviewer}`).bind(personId).first<Reviewer>()
 if (!to) throw new Refusal('Choose a current person with an active owner, administrator or compliance manager account for this business.', 403)
 if (isDrafter(draft, to.operator_id, to.display_name, to.email)) throw new Refusal('The drafter cannot review their own work.', 403)
 return [
  reviewGuard(env, `EXISTS(SELECT 1 FROM policy_revisions r WHERE r.id=? AND r.status='draft' AND r.body_sha256=?
   AND (SELECT a.person_id FROM ${assignment} WHERE a.revision_id=r.id) IS ?
   AND ${handover ? 'EXISTS' : 'NOT EXISTS'}(SELECT 1 FROM ${assignment} JOIN people_departures d ON d.person_id=a.person_id WHERE a.revision_id=r.id))
   AND EXISTS(SELECT 1 FROM ${reviewerAccount} WHERE p.id=? AND o.id=? AND ${currentReviewer})`, draft.id, draft.body_sha256, previous, to.id, to.operator_id),
  env.DB.prepare('INSERT INTO policy_revision_reviewers(revision_id,person_id,operator_id) VALUES(?,?,?) ON CONFLICT(revision_id) DO UPDATE SET person_id=excluded.person_id,operator_id=excluded.operator_id').bind(draft.id, to.id, to.operator_id),
  auditStatement(env, actor, 'policy.reviewer_assigned', 'policy-revision:' + draft.id, now, 'succeeded', to.id, { revision: draft.version }),
  clearReviewGuard(env),
 ]
}
