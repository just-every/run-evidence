import { isIP } from 'node:net'
import type { Bindings } from '../../auth.server'
import { requireCapability } from '../archive/capabilities'
import { auditStatement, text, type Actor, type Input } from '../door'
import { tokenDigest } from '../review/storage'
import { receipt, storedBytes } from '../storage'
import { Refusal } from '../upload'
import { activeReceipt } from '../visibility'
import { emailOf } from './model'

const eligible = `r.origin='manually-asserted' AND ${activeReceipt('r')}
 AND NOT EXISTS (SELECT 1 FROM record_classes WHERE receipt_id=r.id)
 AND NOT EXISTS (SELECT 1 FROM privacy_exhibit_scopes WHERE exhibit_id=r.exhibit_id)
 AND NOT EXISTS (SELECT 1 FROM privacy_erased_exhibits WHERE exhibit_id=r.exhibit_id)`
const publicEnabled = `EXISTS (SELECT 1 FROM trust_settings WHERE singleton=1 AND public_enabled=1)
 AND NOT EXISTS (SELECT 1 FROM portable_capabilities WHERE capability='shares' AND subject='*' AND authorized_at IS NULL)`
const currentVersion = '(SELECT MAX(version) FROM trust_nda_versions WHERE approved_at IS NOT NULL)'
const reportJoin = 'FROM trust_reports p JOIN receipts r ON r.id=p.receipt_id'
const available = `p.withdrawn_at IS NULL AND ${eligible}`
const requester = (id: string) => ({ id, name: 'Report requester', kind: 'token' as const })

interface Report { id: string; title: string; receipt_id: string; withdrawn_at: string | null }
interface ReportRequest {
 id: string
 report_id: string
 title: string
 name: string
 email: string
 company: string
 requested_at: string
 approved_at: string | null
 expires_at: string | null
 revoked_at: string | null
 report_available: number
}
interface Access {
 request_id: string
 title: string
 receipt_id: string
 version: number
 body: string
 accepted_at: string | null
}

export async function ownerReports(env: Bindings) {
 const [uploads, reports, requests] = await Promise.all([
  env.DB.prepare(`SELECT r.id,e.filename,r.added_at FROM receipts r JOIN exhibits e ON e.id=r.exhibit_id WHERE ${eligible} ORDER BY r.added_at DESC,r.id`).all<{id:string;filename:string;added_at:string}>(),
  env.DB.prepare('SELECT id,title,receipt_id,withdrawn_at FROM trust_reports ORDER BY published_at DESC,id').all<Report>(),
  env.DB.prepare(`SELECT q.id,q.report_id,q.name,q.email,q.company,q.requested_at,q.approved_at,q.expires_at,q.revoked_at,p.title,(${available}) AS report_available
   ${reportJoin} JOIN trust_report_requests q ON q.report_id=p.id ORDER BY q.requested_at DESC,q.id`).all<ReportRequest>(),
 ])
 return { uploads: uploads.results, reports: reports.results, requests: requests.results }
}

export async function publishReport(env: Bindings, actor: Actor, input: Input, now: Date) {
 await requireCapability(env, 'shares')
 const id = crypto.randomUUID(), receiptId = text(input, 'receipt_id', 36), title = text(input, 'title', 200)
 const [inserted] = await env.DB.batch([
  env.DB.prepare(`INSERT INTO trust_reports(id,receipt_id,title,published_by,published_at)
   SELECT ?,r.id,?,?,? FROM receipts r WHERE r.id=? AND ${eligible} AND ${currentVersion} IS NOT NULL`)
   .bind(id, title, actor.id, now.toISOString(), receiptId),
  reportDecision(env, actor, 'trust.report-published', id, now, '', receiptId),
 ])
 if (inserted.meta.changes !== 1) throw new Refusal('Choose an eligible upload and approve an NDA before publishing.', 409)
 return {id, title}
}

export const publicReports = async (env: Bindings) =>
 (await env.DB.prepare(`SELECT p.id,p.title ${reportJoin} WHERE ${available} AND ${publicEnabled} AND ${currentVersion} IS NOT NULL ORDER BY p.title,p.id`).all<Pick<Report,'id'|'title'>>()).results

export const publicReport = (env: Bindings, id: string) =>
 env.DB.prepare(`SELECT p.id,p.title ${reportJoin} WHERE p.id=? AND ${available} AND ${publicEnabled} AND ${currentVersion} IS NOT NULL`).bind(id).first<Pick<Report,'id'|'title'>>()

export async function requestReport(env: Bindings, report: string, input: Input, now: Date) {
 const name = text(input, 'name', 200), email = emailOf(input), company = text(input, 'company', 200), id = crypto.randomUUID()
 const [inserted] = await env.DB.batch([
  env.DB.prepare(`INSERT INTO trust_report_requests(id,report_id,name,email,company,requested_at)
   SELECT ?,p.id,?,?,?,? ${reportJoin} WHERE p.id=? AND ${available} AND ${publicEnabled} AND ${currentVersion} IS NOT NULL`)
   .bind(id, name, email, company, now.toISOString(), report),
  reportDecision(env, requester(id), 'trust.report-requested', report, now),
 ])
 if (inserted.meta.changes !== 1) throw new Refusal('Report is unavailable.', 404)
 return { received: true }
}

// The owner verifies the address and delivers the one-time display link.
export async function approveReportRequest(env: Bindings, actor: Actor, id: string, input: Input, now: Date) {
 await requireCapability(env, 'shares')
 if (input.email_verified !== 'yes') throw new Refusal('Confirm that you verified the requester’s email address.')
 const reason = text(input, 'reason', 1000), raw = text(input, 'expires_at', 30)
 const when = new Date(raw.length === 10 ? raw + 'T23:59:59.999Z' : raw)
 if (!Number.isFinite(when.getTime()) || when <= now || (raw.length === 10 && when.toISOString().slice(0,10) !== raw)) throw new Refusal('Give a real future expiry date.')
 const expires = when.toISOString(), at = now.toISOString()
 const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
 const [approved] = await env.DB.batch<{email:string}>([
  env.DB.prepare(`UPDATE trust_report_requests SET approved_at=?,approved_by=?,approval_reason=?,expires_at=?
   WHERE id=? AND approved_at IS NULL AND revoked_at IS NULL AND EXISTS (SELECT 1 ${reportJoin}
    WHERE p.id=trust_report_requests.report_id AND ${available} AND ${publicEnabled}) RETURNING email`).bind(at, actor.id, reason, expires, id),
  env.DB.prepare('INSERT INTO trust_report_links(request_id,token_hash) SELECT ?,? WHERE changes()=1').bind(id, await tokenDigest(token)),
  reportDecision(env, actor, 'trust.report-request-approved', id, now, reason),
 ])
 if (!approved.results.length) throw new Refusal('This pending request cannot be approved.', 409)
 return {email: approved.results[0].email, expires_at: expires, url: env.AUTH_ORIGIN + '/trust/report-access/' + token}
}

export async function withdrawReport(env: Bindings, actor: Actor, id: string, now: Date) {
 const [withdrawn] = await env.DB.batch([
  env.DB.prepare('UPDATE trust_reports SET withdrawn_at=? WHERE id=? AND withdrawn_at IS NULL').bind(now.toISOString(), id),
  reportDecision(env, actor, 'trust.report-withdrawn', id, now),
 ])
 if (withdrawn.meta.changes !== 1) throw new Refusal('This report cannot be withdrawn.', 409)
 return { withdrawn: true }
}

export async function revokeReportRequest(env: Bindings, actor: Actor, id: string, now: Date) {
 const [revoked] = await env.DB.batch([
  env.DB.prepare('UPDATE trust_report_requests SET revoked_at=? WHERE id=? AND revoked_at IS NULL').bind(now.toISOString(), id),
  reportDecision(env, actor, 'trust.report-request-revoked', id, now),
 ])
 if (revoked.meta.changes !== 1) throw new Refusal('This request cannot be closed.', 409)
 return { revoked: true }
}

const accessJoin = `${reportJoin} JOIN trust_report_requests q ON q.report_id=p.id
 JOIN trust_report_links l ON l.request_id=q.id JOIN trust_nda_versions v ON v.version=${currentVersion}`
const accessWhere = `l.token_hash=? AND q.approved_at IS NOT NULL AND q.revoked_at IS NULL AND q.expires_at>?
 AND ${available} AND ${publicEnabled}`
const access = (env: Bindings, hash: string, now: Date) =>
 env.DB.prepare(`SELECT q.id AS request_id,p.title,p.receipt_id,v.version,v.body,a.accepted_at ${accessJoin}
  LEFT JOIN trust_nda_acceptances a ON a.request_id=q.id AND a.version=v.version WHERE ${accessWhere}`)
  .bind(hash, now.toISOString()).first<Access>()

export const reportAccess = async (env: Bindings, token: string, now: Date) => access(env, await tokenDigest(token), now)

export async function acceptReportNda(env: Bindings, token: string, input: Input, request: Request, clock: () => Date) {
 const hash = await tokenDigest(token), row = await access(env, hash, clock())
 if (!row) throw new Refusal('Report access is unavailable.', 404)
 const refuse = async (message: string, status: number) => {
  await auditStatement(env, requester(row.request_id), 'trust.nda-accepted', row.request_id, clock(), 'refused', message, {revision:row.version}).run()
  throw new Refusal(message, status)
 }
 if (input.version !== String(row.version)) return refuse('Review the current NDA version before accepting.', 409)
 if (input.assent !== 'yes') return refuse('Explicit agreement to the NDA is required.', 400)
 if (row.accepted_at) return {version: row.version, accepted_at: row.accepted_at}
 const edgeIp = request.headers.get('cf-connecting-ip')
 const ip = edgeIp && isIP(edgeIp) ? edgeIp : null
 if (!ip && env.AUTH_LOCAL !== 'true') return refuse('Your connection address could not be recorded. Try again or contact the report owner.', 503)
 const now = clock()
 const [inserted] = await env.DB.batch<{accepted_at:string}>([
  env.DB.prepare(`INSERT INTO trust_nda_acceptances(request_id,version,ip_address,accepted_at,assent)
   SELECT q.id,v.version,?,?,1 ${accessJoin} WHERE ${accessWhere} AND v.version=?
   ON CONFLICT(request_id,version) DO NOTHING RETURNING accepted_at`)
   .bind(ip, now.toISOString(), hash, now.toISOString(), row.version),
  reportDecision(env, requester(row.request_id), 'trust.nda-accepted', row.request_id, now, '', row.version),
 ])
 const accepted = inserted.results[0]
 if (accepted) return {version: row.version, accepted_at: accepted.accepted_at}
 const latest = await access(env, hash, clock())
 if (!latest) return refuse('Report access is unavailable.', 404)
 if (latest.version !== row.version || !latest.accepted_at) return refuse('Review the current NDA version before accepting.', 409)
 return {version: latest.version, accepted_at: latest.accepted_at}
}

export async function reportDownload(env: Bindings, token: string, clock: () => Date) {
 const hash = await tokenDigest(token), row = await access(env, hash, clock())
 if (!row) throw new Refusal('Report access is unavailable.', 404)
 const actor = requester(row.request_id)
 if (!row.accepted_at) {
  await auditStatement(env, actor, 'trust.report-download', row.request_id, clock(), 'refused', 'Current NDA assent required.', {revision:row.version}).run()
  throw new Refusal('Accept the current NDA before downloading.', 403)
 }
 const proof = await receipt(env, row.receipt_id)
 const bytes = proof && await storedBytes(env, proof)
 const recheck = async () => {
  const latest = await access(env, hash, clock())
  if (!latest) throw new Refusal('Report access is unavailable.', 404)
  if (!latest.accepted_at || latest.version !== row.version) throw new Refusal('Accept the current NDA before downloading.', 403)
 }
 try {
  if (!bytes || !proof) throw new Refusal('The report file is unavailable.', 404)
  await recheck()
 } catch (error) {
  if (error instanceof Refusal) await auditStatement(env, actor, 'trust.report-download', row.request_id, clock(), 'refused', error.message, {revision:row.version}).run()
  throw error
 }
 await auditStatement(env, actor, 'trust.report-download', row.request_id, clock(), 'succeeded', '', {revision:row.version}).run()
 await recheck()
 return { bytes, filename: proof.filename }
}

export async function exportNdaAcceptances(env: Bindings, actor: Actor, now: Date) {
 const [versions, acceptances] = await env.DB.batch([
  env.DB.prepare('SELECT * FROM trust_nda_versions WHERE approved_at IS NOT NULL ORDER BY version'),
  env.DB.prepare(`SELECT a.request_id,q.report_id,q.name,q.email,q.company,a.ip_address,a.accepted_at,a.version,a.assent
   FROM trust_nda_acceptances a JOIN trust_report_requests q ON q.id=a.request_id ORDER BY a.accepted_at,a.request_id,a.version`),
  auditStatement(env, actor, 'trust.nda-exported', 'nda', now),
 ])
 return { versions: versions.results, acceptances: acceptances.results }
}

function reportDecision(env: Bindings, actor: Actor & {kind?:'token'}, action: string, subject: string, now: Date, reason = '', revision: string | number = '') {
 return env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason,revision)
  SELECT ?,?,?,?,?,?,'succeeded','',?,?,? WHERE changes()=1`)
  .bind(crypto.randomUUID(), actor.kind ?? 'owner', actor.id, actor.name, action, subject, now.toISOString(), reason, String(revision))
}
