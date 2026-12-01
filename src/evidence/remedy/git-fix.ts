import type { Bindings } from '../../auth.server'
import type { Actor } from '../door'
import type { GitRefVerification } from '../collector/profile'
import type { Observation } from '../tests/storage'
import type { Obligation } from './storage'

export const gitFixKinds = {
 prepared: 'git fix prepared',
 approved: 'git fix approved',
 rejected: 'git fix rejected',
 withdrawn: 'git fix withdrawn',
 reported: 'git fix reported',
 retest: 'git fix re-test',
} as const

export interface GitFixProposal {
 cycle: number
 failure: string
 revision: number
 repository: string
 source: string
 source_generation: string
 read_at: string
 head: string
 branches: number
 minimum: number
 branch: string
 assignee: { id: string; name: string }
}

export interface GitFixDecision { cycle: number; proposal: string; reason: string }
export interface GitFixWork extends GitFixDecision { last_read_at: string }
export interface GitFixRetest { proposal: string; collection: string; result: 'pass' | 'fail'; work: string; ref_matches: boolean }
export interface GitFixRow { id: string; kind: typeof gitFixKinds[keyof typeof gitFixKinds]; body: string; observation_id: string; actor_name: string; at: string }
export interface PrivateGitRead { resource: string; at: string; receivedAt: string; collection: string; attributes: Record<string, unknown>; verification?: GitRefVerification }

// Rotation and restore require a new approval for work issued to an earlier collector.
export const liveGitFixSource = `s.status='active' AND s.collector_token_hash IS NOT NULL AND COALESCE(s.rotated_at,s.created_at)=?`

export const gitFixState = `SELECT id FROM obligation_events
 WHERE obligation_id=obligations.id AND kind IN ('git fix prepared','git fix approved','git fix rejected','git fix withdrawn')
 AND json_extract(body,'$.cycle')=obligations.cycles ORDER BY json_extract(body,'$.sequence') DESC LIMIT 1`

export const gitFixWork = `SELECT id FROM obligation_events WHERE obligation_id=obligations.id
 AND kind='${gitFixKinds.reported}' AND json_extract(body,'$.proposal')=?
 ORDER BY json_extract(body,'$.sequence') DESC LIMIT 1`

export const gitFixHistory = async (env: Bindings, id: string) => (await env.DB.prepare(
 "SELECT id,kind,body,observation_id,actor_name,at FROM obligation_events WHERE obligation_id=? AND kind LIKE 'git fix %' ORDER BY json_extract(body,'$.sequence')"
).bind(id).all<GitFixRow>()).results

export async function currentGitFix(env: Bindings, obligation: string) {
 return env.DB.prepare(`SELECT id,kind,body,observation_id,actor_name,at FROM obligation_events WHERE id=(
  SELECT (${gitFixState}) FROM obligations WHERE id=?
 )`).bind(obligation).first<GitFixRow>()
}

export const gitFixEvent = (env: Bindings, id: string, obligation: string, kind: GitFixRow['kind'], actor: Actor, at: string, body: object, observation: string, condition: string, ...parameters: (string | number | null)[]) =>
 env.DB.prepare(`INSERT INTO obligation_events(id,obligation_id,kind,actor_id,actor_name,body,observation_id,at)
  SELECT ?,?,?,?,?,json_set(?,'$.sequence',(
   SELECT COALESCE(MAX(json_extract(body,'$.sequence')),0)+1 FROM obligation_events WHERE obligation_id=? AND kind LIKE 'git fix %'
  )),?,? WHERE ${condition}`).bind(id, obligation, kind, actor.id, actor.name, JSON.stringify(body), obligation, observation, at, ...parameters)

export async function gitFixRetest(env: Bindings, ob: Obligation, observation: Observation, at: string, read?: PrivateGitRead) {
 const approval = await currentGitFix(env, ob.id)
 if (approval?.kind !== gitFixKinds.approved) return { approval: null, proof: null }
 const { proposal } = JSON.parse(approval.body) as GitFixDecision
 const verification = read?.verification
 if (!verification || verification.request !== proposal || read.resource !== ob.resource_id) return { approval: approval.id, proof: null }
 const draft = await env.DB.prepare('SELECT body FROM obligation_events WHERE id=? AND obligation_id=? AND kind=?')
  .bind(proposal, ob.id, gitFixKinds.prepared).first<{ body: string }>()
 const snapshot = draft && JSON.parse(draft.body) as GitFixProposal
 const work = await env.DB.prepare(`SELECT id,body,at FROM obligation_events WHERE id=(SELECT (${gitFixWork}) FROM obligations WHERE id=?)`)
  .bind(proposal, ob.id).first<{ id: string; body: string; at: string }>()
 const result = observation.result
 // Require a new read from the same source after the recorded assignee work.
 const proof = snapshot?.source_generation && work && verification.commit === snapshot.head &&
  read.receivedAt > work.at && at >= work.at &&
  read.at > work.at && read.at > (JSON.parse(work.body) as GitFixWork).last_read_at &&
  observation.source_ref === snapshot.source && observation.revision === snapshot.revision &&
  (result === 'pass' || result === 'fail') ? {
   proposal, collection: read.collection, result: result === 'pass' && verification.matches ? 'pass' : 'fail',
   work: work.id, ref_matches: verification.matches,
  } satisfies GitFixRetest : null
 return { approval: approval.id, proof, snapshot }
}
