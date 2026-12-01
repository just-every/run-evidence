import branding from '../../branding.json'
import { commentSources, type TrackerCommentSource } from '../work/comment-source'
import type { Bindings } from '../../auth.server'
import { Refusal } from '../upload'
import { auditStatement, type Actor } from '../door'
import { sendFollowup, sent as delivered } from '../followup/send'
import { settings } from '../followup/settings'
import type { Observation, TestRow } from '../tests/storage'
import { gitFixEvent, gitFixKinds, gitFixRetest, gitFixState, gitFixWork, liveGitFixSource, type PrivateGitRead } from './git-fix'
// REMEDY-001/002. Each failing item gets one durable obligation with its own SLA
// clock from its first failing observation. Only a later passing observation
// from the item's source closes it; a ticket or a person marking it done does not.
export const defaultSla: Record<string, number> = { critical: 15, high: 30, medium: 60, low: 90 }
export const DAY = 86400000
export interface Obligation { id: string; test_id: string; resource_id: string; severity: string; category: string; state: 'open' | 'awaiting verification' | 'verified' | 'risk accepted'; clock_started_at: string; sla_days: number; sla_policy_id: string | null; opened_observation_id: string; owner_person_id: string | null; next_action: string; target_date: string | null; accepted_until: string | null; accepted_by: string | null; closed_at: string | null; verified_observation_id: string | null; cycles: number }
const system = { id: 'system', name: 'Evidence' }
const policyAt = (category: string, severity: string, at: string) =>
 `SELECT id FROM sla_policies WHERE category=${category} AND severity=${severity} AND effective_at<=${at} ORDER BY effective_at DESC,rowid DESC LIMIT 1`
export async function slaFor(env: Bindings, category: string, severity: string, at: Date) {
 const policy = await env.DB.prepare(`SELECT id,days FROM sla_policies WHERE id=(${policyAt('?', '?', '?')})`).bind(category, severity, at.toISOString()).first<{ id: string; days: number }>()
 return policy ? { days: policy.days, id: policy.id } : { days: defaultSla[severity] ?? 30, id: null }
}
export async function slaForCreatedItems(env: Bindings, category: string, items: { id: string; severity: string; created_at: string }[]) {
 const { results } = await env.DB.prepare(`SELECT json_extract(item.value,'$.id') AS item_id, json_extract(item.value,'$.severity') AS severity, p.id,p.days
  FROM json_each(?) item LEFT JOIN sla_policies p ON p.id=(${policyAt('?', "json_extract(item.value,'$.severity')", "json_extract(item.value,'$.created_at')")})`)
  .bind(JSON.stringify(items.map(({ id, severity, created_at }) => ({ id, severity, created_at }))), category)
  .all<{ item_id: string; severity: string; id: string | null; days: number | null }>()
 return new Map(results.map(row => [row.item_id, { id: row.id, days: row.days ?? defaultSla[row.severity] ?? 30 }]))
}
export const event = (env: Bindings, obligation: string, kind: string, actor: Actor, at: string, body = '', observation: string | null = null) => env.DB.prepare('INSERT INTO obligation_events(id,obligation_id,kind,actor_id,actor_name,body,observation_id,at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(), obligation, kind, actor.id, actor.name, body, observation, at)
const observedTransition = (env: Bindings, obligation: string, kind: 'verified' | 'retest failed', at: string, body: string, observation: string) =>
 env.DB.prepare(`INSERT INTO obligation_events(id,obligation_id,kind,actor_id,actor_name,body,observation_id,at)
  SELECT ?,?,?,?,?,?,?,? WHERE changes()=1
   AND (?='verified' OR EXISTS (SELECT 1 FROM obligations WHERE id=? AND state='open'))`)
  .bind(crypto.randomUUID(), obligation, kind, system.id, system.name, body, observation, at, kind, obligation)

// Statements that move obligations after a run's observations are appended.
export async function remediationStatements(env: Bindings, test: TestRow, observations: Observation[], now: Date, gitRead?: PrivateGitRead) {
 const statements: D1PreparedStatement[] = [], at = now.toISOString()
 if (!observations.length) return statements
 const existing = new Map((await env.DB.prepare('SELECT * FROM obligations WHERE test_id=?').bind(test.id).all<Obligation>()).results.map(o => [o.resource_id, o]))
 const sla = await slaFor(env, test.category, test.severity, now)
 for (const o of observations) {
  const ob = existing.get(o.resource_id), label = o.source_kind === 'source-reported' ? 'source-reported data' : 'a fresh source read'
  if (ob && ob.state !== 'verified' && o.source_ref.startsWith('private-git:') && (o.result === 'pass' || o.result === 'fail')) {
   const { approval, proof, snapshot } = await gitFixRetest(env, ob, o, at, gitRead)
   if (approval) {
    if (proof && gitRead && snapshot) {
     const status = proof.result === 'pass' ? "state='verified',closed_at=?,verified_observation_id=?" : "state=CASE WHEN state='awaiting verification' THEN 'open' ELSE state END"
     statements.push(env.DB.prepare(`UPDATE obligations SET ${status} WHERE id=? AND state<>'verified' AND (${gitFixState})=? AND (${gitFixWork})=?
      AND owner_person_id=? AND NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=obligations.owner_person_id)
      AND EXISTS (SELECT 1 FROM tests t JOIN resources r ON r.id=obligations.resource_id JOIN connections s ON r.source_ref='private-git:'||s.id
       WHERE t.id=obligations.test_id AND t.enabled=1 AND t.revision=? AND r.removed_at IS NULL AND r.observed_at=? AND s.last_success_at=r.observed_at AND ${liveGitFixSource}
        AND (s.rotated_at IS NULL OR s.rotated_at<=r.observed_at))`)
      .bind(...(proof.result === 'pass' ? [at, o.id] : []), ob.id, approval, proof.proposal, proof.work, snapshot.assignee.id, o.revision, gitRead.at, snapshot.source_generation),
     gitFixEvent(env, crypto.randomUUID(), ob.id, gitFixKinds.retest, system, at, proof, o.id, 'changes()=1'),
     proof.result === 'pass'
      ? observedTransition(env, ob.id, 'verified', at, 'Passed on a fresh private Git collector read.', o.id)
      : observedTransition(env, ob.id, 'retest failed', at, proof.ref_matches ? 'The branch count still fails. ' + o.reason : 'The approved ref does not point to the approved commit.', o.id))
    }
    continue
   }
   if (o.result === 'pass') {
    // Approval can arrive while this evaluation is in flight.
    statements.push(env.DB.prepare(`UPDATE obligations SET state='verified',closed_at=?,verified_observation_id=? WHERE id=? AND state<>'verified'
     AND NOT EXISTS (SELECT 1 FROM obligation_events WHERE id=(${gitFixState}) AND kind=?)`).bind(at, o.id, ob.id, gitFixKinds.approved),
    observedTransition(env, ob.id, 'verified', at, 'Passed on ' + label + '.', o.id))
    continue
   }
  }
  if (o.result === 'fail') {
   if (!ob) {
    const id = crypto.randomUUID()
    statements.push(env.DB.prepare("INSERT INTO obligations(id,test_id,resource_id,severity,category,state,clock_started_at,sla_days,sla_policy_id,opened_observation_id) VALUES(?,?,?,?,?,'open',?,?,?,?)").bind(id, test.id, o.resource_id, test.severity, test.category, at, sla.days, sla.id, o.id), event(env, id, 'opened', system, at, o.reason, o.id))
   } else if (ob.state === 'verified') {
    statements.push(env.DB.prepare("UPDATE obligations SET state='open',clock_started_at=?,sla_days=?,sla_policy_id=?,closed_at=NULL,verified_observation_id=NULL,accepted_until=NULL,accepted_by=NULL,cycles=cycles+1 WHERE id=?").bind(at, sla.days, sla.id, ob.id), event(env, ob.id, 'reopened', system, at, 'Failed again after a verified fix: ' + o.reason, o.id))
   } else if (ob.state === 'awaiting verification') {
    statements.push(env.DB.prepare("UPDATE obligations SET state='open' WHERE id=?").bind(ob.id), event(env, ob.id, 'retest failed', system, at, 'Work was marked done but the re-test still fails; the obligation stays open and its SLA clock keeps running. ' + o.reason, o.id))
   } else if (ob.state === 'risk accepted' && ob.accepted_until && ob.accepted_until <= at) {
    statements.push(env.DB.prepare("UPDATE obligations SET state='open',accepted_until=NULL WHERE id=?").bind(ob.id), event(env, ob.id, 'acceptance expired', system, at, 'Risk acceptance expired while the item still fails.', o.id))
   }
  } else if (o.result === 'pass' && ob && ob.state !== 'verified') {
   statements.push(env.DB.prepare("UPDATE obligations SET state='verified',closed_at=?,verified_observation_id=? WHERE id=?").bind(at, o.id, ob.id), event(env, ob.id, 'verified', system, at, 'Passed on ' + label + '.', o.id))
  }
 }
 return statements
}
export async function requireObligation(env: Bindings, id: string) { const row = await env.DB.prepare('SELECT * FROM obligations WHERE id=?').bind(id).first<Obligation>(); if (!row) throw new Refusal('Obligation not found.', 404); return row }
export async function assign(env: Bindings, actor: Actor, id: string, owner: string, nextAction: string, target: string | null, now: Date) {
 await requireObligation(env, id); const at = now.toISOString()
 await env.DB.batch([env.DB.prepare('UPDATE obligations SET owner_person_id=?,next_action=?,target_date=? WHERE id=?').bind(owner, nextAction, target, id), event(env, id, 'assigned', actor, at, nextAction + (target ? ` (target ${target})` : '')), auditStatement(env, actor, 'remediation.assigned', 'obligation:' + id, now)])
}
// FOLLOWUP-002: Acknowledge and Reassign from the private obligation page.
// Neither closes anything; only a passing re-test does. The recorded person is
// the signed-in owner session acting for the assigned person (no delegated
// roles exist yet), and the event says so.
export async function acknowledge(env: Bindings, actor: Actor, id: string, now: Date) {
 const row = (await obligations(env, now)).find(o => o.id === id); if (!row) throw new Refusal('Obligation not found.', 404)
 if (row.state === 'verified') throw new Refusal('A verified obligation needs no acknowledgement.', 409)
 await env.DB.batch([event(env, id, 'acknowledged', actor, now.toISOString(), `Acknowledged by ${actor.name} (signed-in owner session) for ${row.owner_name ?? 'an obligation with no assigned owner'}; the obligation stays open until a passing re-test.`), auditStatement(env, actor, 'remediation.acknowledged', 'obligation:' + id, now)])
}
export async function reassign(env: Bindings, actor: Actor, id: string, owner: { id: string; name: string }, reason: string, now: Date) {
 const row = (await obligations(env, now)).find(o => o.id === id); if (!row) throw new Refusal('Obligation not found.', 404)
 if (row.state === 'verified') throw new Refusal('A verified obligation cannot be reassigned.', 409)
 if (row.owner_person_id === owner.id) throw new Refusal('That person already owns this obligation.', 409)
 await env.DB.batch([env.DB.prepare('UPDATE obligations SET owner_person_id=? WHERE id=?').bind(owner.id, id), event(env, id, 'reassigned', actor, now.toISOString(), `From ${row.owner_name ?? 'nobody'} to ${owner.name}: ${reason}`), auditStatement(env, actor, 'remediation.reassigned', 'obligation:' + id, now, 'succeeded', owner.name, { reason })])
}
export async function note(env: Bindings, actor: Actor, id: string, kind: 'comment' | 'change attached', body: string, now: Date) {
 await requireObligation(env, id)
 await env.DB.batch([event(env, id, kind, actor, now.toISOString(), body), auditStatement(env, actor, 'remediation.' + kind.replace(' ', '-'), 'obligation:' + id, now)])
}
// Marking work done never closes the obligation: it waits for a re-test.
export async function markDone(env: Bindings, actor: Actor, id: string, body: string, now: Date) {
 const row = await requireObligation(env, id), at = now.toISOString()
 if (row.state !== 'open') throw new Refusal('Only open work can be marked done.', 409)
 await env.DB.batch([
  env.DB.prepare("UPDATE obligations SET state='awaiting verification' WHERE id=? AND state='open'").bind(id),
  event(env, id, 'marked done', actor, at, body || 'Marked done; awaiting an independent re-test.'),
  env.DB.prepare('INSERT INTO retests(id,obligation_id,reason,queued_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING').bind(crypto.randomUUID(), id, 'Linked work closed in Evidence', at),
  auditStatement(env, actor, 'remediation.marked-done', 'obligation:' + id, now),
 ])
}
export async function queueRetest(env: Bindings, actor: Actor, id: string, reason: string, now: Date) {
 await requireObligation(env, id); const at = now.toISOString()
 await env.DB.batch([env.DB.prepare('INSERT INTO retests(id,obligation_id,reason,queued_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING').bind(crypto.randomUUID(), id, reason, at), event(env, id, 're-test requested', actor, at, reason)])
}
export async function acceptRisk(env: Bindings, actor: Actor, id: string, rationale: string, until: string, now: Date) {
 const row = await requireObligation(env, id), at = now.toISOString()
 if (row.state === 'verified') throw new Refusal('Verified work needs no acceptance.', 409)
 if (!(Date.parse(until) > now.getTime())) throw new Refusal('A risk acceptance needs a future expiry.')
 const expiry = new Date(Date.parse(until)).toISOString()
 await env.DB.batch([
  env.DB.prepare("UPDATE obligations SET state='risk accepted',accepted_until=?,accepted_by=? WHERE id=?").bind(expiry, actor.name, id),
  event(env, id, 'risk accepted', actor, at, `${rationale} (approved by ${actor.name} until ${expiry})`),
  auditStatement(env, actor, 'remediation.risk-accepted', 'obligation:' + id, now, 'succeeded', 'until ' + expiry),
 ])
}
// Paused time: approved, expiring exceptions overlapping the running clock.
export function slaStatus(o: Obligation, exceptions: { test_id: string; resource_id: string | null; approved_at: string; expires_at: string; revoked_at: string | null }[], now: Date) {
 const start = Date.parse(o.clock_started_at), end = o.closed_at ? Date.parse(o.closed_at) : now.getTime()
 const intervals = exceptions.filter(e => e.test_id === o.test_id && (e.resource_id === null || e.resource_id === o.resource_id)).map(e => ({
  from: Math.max(start, Date.parse(e.approved_at)), to: Math.min(end, Date.parse(e.revoked_at ?? e.expires_at), Date.parse(e.expires_at)),
 })).filter(i => i.to > i.from).sort((a,b) => a.from - b.from)
 let paused = 0, through = start
 for (const interval of intervals) { paused += Math.max(0, interval.to - Math.max(through, interval.from)); through = Math.max(through, interval.to) }
 const due = start + o.sla_days * DAY + paused, pausedNow = o.state !== 'verified' && exceptions.some(e => e.test_id === o.test_id && (e.resource_id === null || e.resource_id === o.resource_id) && !e.revoked_at && Date.parse(e.approved_at) <= now.getTime() && Date.parse(e.expires_at) > now.getTime())
 const status = o.state === 'verified' ? (end <= due ? 'resolved within SLA' : 'resolved after SLA') : now.getTime() >= due ? 'SLA missed' : now.getTime() >= due - Math.max(DAY, o.sla_days * DAY * 0.2) ? 'approaching' : 'within SLA'
 return { due: new Date(due).toISOString(), status, paused: pausedNow, pausedMs: paused, hoursToRemediate: o.closed_at ? Math.round((end - start) / 3600000) : null }
}
export const allExceptions = async (env: Bindings) => (await env.DB.prepare('SELECT test_id,resource_id,approved_at,expires_at,revoked_at FROM test_exceptions').all<{ test_id: string; resource_id: string | null; approved_at: string; expires_at: string; revoked_at: string | null }>()).results
export interface QueueRow extends Obligation { test_name: string; catalogue_id: string | null; resource_name: string; resource_type: string; source_kind: string; owner_name: string | null; owner_email: string | null; owner_left_at: string | null }
export async function obligations(env: Bindings, now: Date) {
 const rows = (await env.DB.prepare('SELECT o.*,t.name AS test_name,t.catalogue_id,r.display_name AS resource_name,r.type AS resource_type,r.source_kind,p.name AS owner_name,p.email AS owner_email,(SELECT departed_at FROM people_departures d WHERE d.person_id=o.owner_person_id) AS owner_left_at FROM obligations o JOIN tests t ON t.id=o.test_id JOIN resources r ON r.id=o.resource_id LEFT JOIN people p ON p.id=o.owner_person_id ORDER BY o.clock_started_at,r.display_name,o.id').all<QueueRow>()).results
 const exceptions = await allExceptions(env)
 return rows.map(o => ({ ...o, sla: slaStatus(o, exceptions, now) }))
}
export interface ObligationEvent { kind: string; actor_name: string; body: string; observation_id: string | null; at: string; tracker_comment?: TrackerCommentSource }
export async function obligationEvents(env: Bindings, id: string): Promise<ObligationEvent[]> {
 const rows = (await env.DB.prepare('SELECT id,kind,actor_name,body,observation_id,at FROM obligation_events WHERE obligation_id=? ORDER BY at,rowid').bind(id).all<ObligationEvent & { id: string }>()).results
 const sources = await commentSources(env, id)
 return rows.map(({ id, ...event }) => ({ ...event, ...(sources.has(id) ? { tracker_comment: sources.get(id)! } : {}) }))
}
// Automatic re-tests: queued by closed work, run within one scheduler tick.
export async function runRetests(env: Bindings, now: Date, run: (testId: string, resourceIds: string[]) => Promise<{ run: string }>) {
 const { results } = await env.DB.prepare('SELECT q.id,o.test_id,o.resource_id FROM retests q JOIN obligations o ON o.id=q.obligation_id WHERE q.done_at IS NULL ORDER BY q.queued_at,q.rowid').all<{ id: string; test_id: string; resource_id: string }>()
 // One read/evaluation per test, restricted to the requested items. A large
 // whole-test ticket must not wait behind the former 50-item cron slice.
 const groups = new Map<string, typeof results>()
 for (const item of results) groups.set(item.test_id, [...(groups.get(item.test_id) ?? []), item])
 for (const [test, items] of groups) {
  const outcome = await run(test, [...new Set(items.map(i => i.resource_id))])
  await env.DB.prepare('UPDATE retests SET run_id=?,done_at=? WHERE id IN (SELECT value FROM json_each(?)) AND done_at IS NULL').bind(outcome.run, now.toISOString(), JSON.stringify(items.map(i => i.id))).run()
 }
 return results.length
}
// Expired acceptances reopen; approaching and missed SLAs escalate by email once per cycle.
export async function escalate(env: Bindings, now: Date) {
 const at = now.toISOString()
 for (const o of (await env.DB.prepare("SELECT id FROM obligations WHERE state='risk accepted' AND accepted_until<=?").bind(at).all<{ id: string }>()).results)
  await env.DB.batch([env.DB.prepare("UPDATE obligations SET state='open',accepted_until=NULL WHERE id=? AND state='risk accepted'").bind(o.id), event(env, o.id, 'acceptance expired', system, at, 'Risk acceptance expired; the obligation is open again.')])
 let sent = 0
 // Owner rules: a missed SLA can repeat every few days and, after a set number
 // of days, escalate to the escalation contact (FOLLOWUP-001).
 const rules = await settings(env), escalationTo = rules.escalation_person_id ? (await env.DB.prepare('SELECT email FROM people WHERE id=?').bind(rules.escalation_person_id).first<{ email: string }>())?.email ?? env.OWNER_EMAIL : env.OWNER_EMAIL
 for (const o of await obligations(env, now)) {
  if (o.state === 'verified' || o.state === 'risk accepted' || !['approaching', 'SLA missed'].includes(o.sla.status)) continue
  const missed = o.sla.status === 'SLA missed', kind = missed ? 'sla-missed' : 'sla-approaching', link = `${env.AUTH_ORIGIN}/app/remediation/${o.id}`
  const late = now.getTime() - Date.parse(o.sla.due), repeat = missed && rules.repeat_days ? Math.floor(late / (rules.repeat_days * DAY)) : 0
  const result = await sendFollowup(env, { kind, subject: o.id, cycle: String(o.cycles) + (repeat ? ':r' + repeat : ''), recipient: o.owner_email ?? env.OWNER_EMAIL, title: `${missed ? 'SLA missed' : 'SLA approaching'}: ${o.test_name} on ${o.resource_name}`, text: `${o.test_name} fails on ${o.resource_name}. Remediate by ${o.sla.due.slice(0, 10)} (${o.sla.status}).\n\nOpen the obligation in ${branding.name}: ${link}\n\nA sent reminder is not proof that anyone acted; only a passing re-test closes this.`, link }, now)
  if (delivered(result)) { sent++; await event(env, o.id, 'escalated', system, at, `${kind} ${repeat ? `reminder ${repeat + 1} ` : ''}to ${o.owner_email ? 'the assigned owner' : 'the installation owner'}: ${result}`).run() }
  if (missed && rules.escalate_after_days && late >= rules.escalate_after_days * DAY) {
   const up = await sendFollowup(env, { kind: 'sla-escalated', subject: o.id, cycle: String(o.cycles), recipient: escalationTo, title: `Escalation: ${o.test_name} on ${o.resource_name} is ${Math.floor(late / DAY)} days past its SLA`, text: `${o.test_name} still fails on ${o.resource_name}, owned by ${o.owner_name ?? 'nobody'}. It was due ${o.sla.due.slice(0, 10)}.\n\nOpen the obligation in ${branding.name}: ${link}`, link }, now)
   if (delivered(up)) { sent++; await event(env, o.id, 'escalated', system, at, `escalated to ${rules.escalation_person_id ? 'the escalation contact' : 'the installation owner'}: ${up}`).run() }
  }
 }
 return sent
}
