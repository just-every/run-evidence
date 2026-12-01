import type { Bindings } from '../../auth.server'
import { auditStatement, type Actor } from '../door'

export interface Reassessment {
 id: string
 vendor_id: string
 kind: 'access_changed' | 'review_due'
 reason: string
 prior_approval_id: string
 opened_at: string
 decision_id: string | null
}

const latestApproval = '(SELECT id FROM vendor_approvals WHERE vendor_id=v.id ORDER BY decided_at DESC,rowid DESC LIMIT 1)'
export const reassessmentsOf = async (env: Bindings, vendor: string) => (await env.DB.prepare('SELECT * FROM vendor_reassessments WHERE vendor_id=? ORDER BY opened_at,rowid').bind(vendor).all<Reassessment>()).results

export function accessReassessment(env: Bindings, actor: Actor, vendor: string, access: string | null, types: string[], reason: string, now: Date) {
 const id = crypto.randomUUID()
 // Compare against the stored values in the profile edit transaction. Checkbox
 // order and replays of an already saved access change don't open another case.
 const open = env.DB.prepare(`INSERT INTO vendor_reassessments(id,vendor_id,kind,reason,prior_approval_id,opened_at)
  SELECT ?1,v.id,'access_changed',?2,a.id,?3 FROM vendors v
  JOIN vendor_approvals a ON a.id=${latestApproval}
  LEFT JOIN vendor_profiles p ON p.vendor_id=v.id
  WHERE v.id=?4 AND a.decision IN ('approved','conditional') AND (
   v.data_access IS NOT COALESCE(?5,v.data_access)
   OR EXISTS(SELECT value FROM json_each(p.data_types) EXCEPT SELECT value FROM json_each(?6))
   OR EXISTS(SELECT value FROM json_each(?6) EXCEPT SELECT value FROM json_each(p.data_types))
  )`).bind(id, reason, now.toISOString(), vendor, access, JSON.stringify(types))
 const audit = auditStatement(env, actor, 'vendor.reassessment-opened', 'vendor:' + vendor, now, 'succeeded', 'Data access changed', { reason, revision: id, afterChange: true })
 return [open, audit]
}

export async function openDueReassessments(env: Bindings, now: Date) {
 const at = now.toISOString(), today = at.slice(0, 10)
 const dueApproval = "a.decision IN ('approved','conditional') AND a.reassess_by<=?"
 const due = (await env.DB.prepare(`SELECT v.id AS vendor_id,a.id AS approval_id,a.reassess_by FROM vendors v
  JOIN vendor_approvals a ON a.id=${latestApproval} WHERE ${dueApproval}
  AND NOT EXISTS(SELECT 1 FROM vendor_reassessments r WHERE r.prior_approval_id=a.id AND r.kind='review_due')
  ORDER BY a.reassess_by,v.id LIMIT 50`).bind(today).all<{ vendor_id: string; approval_id: string; reassess_by: string }>()).results
 let opened = 0
 for (const { vendor_id, approval_id, reassess_by } of due) {
  const id = crypto.randomUUID(), reason = `The prior approval called for a review by ${reassess_by}.`
  const [saved] = await env.DB.batch([
   env.DB.prepare(`INSERT INTO vendor_reassessments(id,vendor_id,kind,reason,prior_approval_id,opened_at)
    SELECT ?,v.id,'review_due',?,a.id,? FROM vendors v JOIN vendor_approvals a ON a.id=? AND a.vendor_id=v.id
    WHERE v.id=? AND a.id=${latestApproval} AND ${dueApproval} ON CONFLICT(prior_approval_id) WHERE kind='review_due' DO NOTHING`).bind(id, reason, at, approval_id, vendor_id, today),
   auditStatement(env, { id: 'system', name: 'Evidence scheduler', kind: 'system' }, 'vendor.reassessment-opened', 'vendor:' + vendor_id, now, 'succeeded', 'Review due', { reason, revision: id, afterChange: true }),
  ])
  opened += saved.meta.changes
 }
 return opened
}
