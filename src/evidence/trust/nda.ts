import type { Bindings } from '../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../door'
import { Refusal } from '../upload'

export interface NdaVersion {
 version: number
 body: string
 drafted_by: string
 drafted_name: string
 drafted_at: string
 approved_by: string | null
 approved_name: string | null
 approved_at: string | null
 approval_reason: string | null
}

export const ndaVersions = async (env: Bindings) =>
 (await env.DB.prepare('SELECT * FROM trust_nda_versions ORDER BY version DESC').all<NdaVersion>()).results

export async function draftNda(env: Bindings, actor: Actor, input: Input, now: Date) {
 const body = text(input, 'body', 10000)
 const [inserted] = await env.DB.batch<NdaVersion>([
  env.DB.prepare(`INSERT INTO trust_nda_versions(version,body,drafted_by,drafted_name,drafted_at)
   SELECT COALESCE(MAX(version),0)+1,?,?,?,? FROM trust_nda_versions RETURNING *`).bind(body, actor.id, actor.name, now.toISOString()),
  env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason,revision)
   SELECT ?,'owner',?,?,'trust.nda-drafted','nda','succeeded','',?,'',CAST(MAX(version) AS TEXT) FROM trust_nda_versions`)
   .bind(crypto.randomUUID(), actor.id, actor.name, now.toISOString()),
 ])
 return inserted.results[0]
}

export async function approveNda(env: Bindings, actor: Actor, version: number, input: Input, now: Date) {
 const reason = text(input, 'reason', 1000)
 const [updated] = await env.DB.batch<NdaVersion>([
  env.DB.prepare(`UPDATE trust_nda_versions SET approved_by=?,approved_name=?,approved_at=?,approval_reason=?
   WHERE version=? AND approved_at IS NULL AND version=(SELECT MAX(version) FROM trust_nda_versions) RETURNING *`)
   .bind(actor.id, actor.name, now.toISOString(), reason, version),
  env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason,revision)
   SELECT ?,'owner',?,?,'trust.nda-approved','nda','succeeded','',?,?,? WHERE changes()=1`)
   .bind(crypto.randomUUID(), actor.id, actor.name, now.toISOString(), reason, String(version)),
 ])
 if (!updated.results.length) {
  await auditStatement(env, actor, 'trust.nda-approved', 'nda', now, 'refused', 'Only the latest unapproved draft can be approved.', { reason, revision: version }).run()
  throw new Refusal('Only the latest unapproved NDA draft can be approved.', 409)
 }
 return updated.results[0]
}
