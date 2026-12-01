import type { Bindings } from '../../auth.server'
import { requireCapability } from '../archive/capabilities'
import { auditStatement, text, type Actor, type Input } from '../door'
import { validDate } from '../model'
import type { ChecklistArea } from '../program/checklist'
import { safeHeaders } from '../review/frame'
import { tokenDigest } from '../review/storage'
import { receipt, storedBytes } from '../storage'
import { Refusal } from '../upload'
import { activeReceipt } from '../visibility'
import { emailOf, settings } from './model'

type Report = { id:string; title:string; receipt_id:string; sha256:string }
type ReportReceipt = { id:string; filename:string; covered_from:string; covered_to:string; sha256:string }
type ReportRequest = { id:string; report_id:string; email:string; company:string; reason:string; requested_at:string }
type Decision = 'approved'|'denied'
type OwnerRequest = ReportRequest & { title:string; decision:Decision|null; review_reason:string|null; reviewed_name:string|null; reviewed_at:string|null; expires_at:string|null; revoked_at:string|null; revoked_by:string|null; can_approve:number; has_local_grant:number }
type IssuedReport = { id:string; email:string; title:string; expires_at:string; url:string }

export const reportSecret = /[a-f0-9]{64}/.source
export const reportRequestPath = (id:string) => '/trust/reports/'+id+'/request'
const reportDownloadPath = (id:string,token:string) => '/trust/reports/'+id+'/download/'+token
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2,'0')).join('')
const unavailable = () => new Refusal('Report access unavailable.',404)

// A publication pins one custody receipt and its digest. Connector output and
// receipts under a private record or entity classification never enter this scope.
const receiptJoin = 'receipts r JOIN exhibits e ON e.id=r.exhibit_id'
const eligible = `e.media_type='application/pdf' AND r.origin<>'source-observed' AND ${activeReceipt('r')}
 AND NOT EXISTS(SELECT 1 FROM record_classes c WHERE c.receipt_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM privacy_exhibit_scopes p WHERE p.exhibit_id=r.exhibit_id)
 AND NOT EXISTS(SELECT 1 FROM privacy_erased_exhibits p WHERE p.exhibit_id=r.exhibit_id)`
const publishedReports = `FROM trust_reports t JOIN receipts r ON r.id=t.receipt_id AND r.sha256=t.sha256
 JOIN exhibits e ON e.id=r.exhibit_id`
const publicEnabled = `EXISTS(SELECT 1 FROM trust_settings WHERE singleton=1 AND public_enabled=1)
 AND NOT EXISTS(SELECT 1 FROM portable_capabilities WHERE capability='shares' AND subject='*' AND authorized_at IS NULL)`

export async function publicReports(env:Bindings) {
 return (await env.DB.prepare(`SELECT t.id,t.title ${publishedReports}
  WHERE ${eligible} AND ${publicEnabled} ORDER BY t.published_at DESC,t.id`).all<Pick<Report,'id'|'title'>>()).results
}
export async function publicReport(env:Bindings,id:string) {
 const row=await env.DB.prepare(`SELECT t.id,t.title ${publishedReports}
  WHERE t.id=? AND ${eligible} AND ${publicEnabled}`).bind(id).first<Pick<Report,'id'|'title'>>()
 if(!row)throw unavailable()
 return row
}

export async function ownerReports(env:Bindings,includeReceiptChoices:boolean,now:Date) {
 const [listings,requests,receipts,rules]=await Promise.all([
  env.DB.prepare(`SELECT t.*,e.filename,(${eligible}) AS eligible ${publishedReports} ORDER BY t.published_at DESC,t.id`).all<Report&{filename:string;published_name:string;published_at:string;eligible:number}>(),
  env.DB.prepare(`SELECT q.*,t.title,d.decision,d.reason AS review_reason,d.reviewed_name,d.reviewed_at,d.expires_at,d.revoked_at,d.revoked_by,
   (c.request_id IS NOT NULL AND ${eligible} AND ${publicEnabled}) AS can_approve,
   (c.grant_hash IS NOT NULL) AS has_local_grant
   ${publishedReports} JOIN trust_report_requests q ON q.report_id=t.id
   LEFT JOIN trust_report_decisions d ON d.request_id=q.id LEFT JOIN trust_report_credentials c ON c.request_id=q.id
   ORDER BY q.requested_at DESC,q.id`).all<OwnerRequest>(),
  includeReceiptChoices?env.DB.prepare(`SELECT r.id,r.covered_from,r.covered_to,r.sha256,e.filename FROM ${receiptJoin}
   WHERE ${eligible} ORDER BY r.added_at DESC,r.id`).all<ReportReceipt>():null,
  settings(env),
 ])
 return {listings:listings.results,requests:requests.results,receipts:receipts?.results??[],public_enabled:!!rules.public_enabled,now:now.toISOString()}
}

export async function reportChecklist(env:Bindings):Promise<ChecklistArea> {
 const result=await env.DB.prepare(`SELECT t.id,t.published_at AS at,'Restricted report listing' AS label,
  CASE WHEN ${eligible} AND ${publicEnabled} THEN 'Published' ELSE 'Unavailable' END AS state
  ${publishedReports}
  UNION ALL
  SELECT q.id,q.requested_at,'Prospect access request',
   CASE d.decision WHEN 'approved' THEN 'Reviewed · approved' WHEN 'denied' THEN 'Reviewed · denied' ELSE 'Awaiting review' END
  FROM trust_report_requests q LEFT JOIN trust_report_decisions d ON d.request_id=q.id
  ORDER BY at DESC,id`).all<{id:string;at:string;label:string;state:string}>()
 // This installation-wide checklist also appears in program exports. Keep
 // prospect details in the owner-only report register.
 const records=result.results.map(r=>({id:r.id,href:'/app/trust/reports#record-'+r.id,label:r.label+' · '+r.at,state:r.state}))
 const ready=records.filter(r=>r.state==='Published'||r.state.startsWith('Reviewed')).length
 return {area:'Trust center',ready,total:records.length,available:true,refs:[],records}
}

export async function publishReport(env:Bindings,actor:Actor,input:Input,now:Date) {
 await requireCapability(env,'shares')
 const id=crypto.randomUUID(),title=text(input,'title',200),receiptId=text(input,'receipt_id',128)
 const row=await receipt(env,receiptId)
 const allowed=()=>env.DB.prepare(`SELECT r.sha256 FROM ${receiptJoin} WHERE r.id=? AND ${eligible}`).bind(receiptId).first<{sha256:string}>()
 const bytes=row&&await allowed()?await storedBytes(env,row):null
 if(!row||!bytes||new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-'||!await allowed())
  throw new Refusal('Choose an available PDF receipt that is eligible for prospect access.',409)
 await env.DB.batch([
  env.DB.prepare('INSERT INTO trust_reports(id,receipt_id,sha256,title,published_by,published_name,published_at) VALUES(?,?,?,?,?,?,?)')
   .bind(id,row.id,row.sha256,title,actor.id,actor.name,now.toISOString()),
  auditStatement(env,actor,'trust.report-published',id,now,'succeeded','Receipt '+row.id,{revision:row.sha256}),
 ])
 return {id,title,receipt_id:row.id,sha256:row.sha256}
}

export async function requestReport(env:Bindings,reportId:string,input:Input,now:Date) {
 const email=emailOf(input),company=text(input,'company',200),reason=text(input,'reason',1000)
 await publicReport(env,reportId)
 const id=crypto.randomUUID(),requestCode=secret(),at=now.toISOString()
 const actor={id,name:'Report requester',kind:'token' as const}
 await env.DB.batch([
  env.DB.prepare('INSERT INTO trust_report_requests(id,report_id,email,company,reason,requested_at) VALUES(?,?,?,?,?,?)')
   .bind(id,reportId,email,company,reason,at),
  env.DB.prepare('INSERT INTO trust_report_credentials(request_id,request_hash) VALUES(?,?)').bind(id,await tokenDigest(requestCode)),
  auditStatement(env,actor,'trust.report-requested',reportId,now),
 ])
 return {id,request_code:requestCode}
}

function reportExpiry(input:Input,now:Date) {
 const raw=text(input,'expires_at',24)
 const date=raw.length===10?raw+'T23:59:59.999Z':raw
 const at=Date.parse(date)
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(date)||!validDate(date.slice(0,10))||!Number.isFinite(at)||at<=now.getTime()||new Date(at).toISOString().replace('.000Z','Z')!==date.replace('.000Z','Z'))
  throw new Refusal('Choose a future UTC expiry for the report link.')
 return new Date(at).toISOString()
}

export function reviewReportRequest(env:Bindings,actor:Actor,id:string,input:Input,now:Date,decision:'approved'):Promise<IssuedReport>
export function reviewReportRequest(env:Bindings,actor:Actor,id:string,input:Input,now:Date,decision:'denied'):Promise<{id:string;decision:'denied'}>
export async function reviewReportRequest(env:Bindings,actor:Actor,id:string,input:Input,now:Date,decision:Decision) {
 const reason=text(input,'reason',1000)
 const row=await env.DB.prepare(`SELECT q.email,t.id AS report_id,t.title,t.sha256,t.receipt_id,
  (c.request_id IS NOT NULL AND ${eligible} AND ${publicEnabled}) AS can_approve
  ${publishedReports} JOIN trust_report_requests q ON q.report_id=t.id
  LEFT JOIN trust_report_credentials c ON c.request_id=q.id WHERE q.id=?`).bind(id)
  .first<Pick<Report,'title'|'sha256'|'receipt_id'>&{report_id:string;email:string;can_approve:number}>()
 if(!row)throw new Refusal('Report request not found.',404)
 const approval=decision==='approved'
 const expires=approval?reportExpiry(input,now):null
 const token=approval?secret():null
 if(approval) {
  await requireCapability(env,'shares')
  if(!row.can_approve)throw new Refusal('The eligible receipt or original request code is unavailable. Ask the prospect to submit a new request when the report is available.',409)
  const original=await receipt(env,row.receipt_id)
  if(!original||original.sha256!==row.sha256||!await storedBytes(env,original))
   throw new Refusal('The original report PDF is unavailable. Restore the verified bytes before approving access.',409)
 }
 try {
  await env.DB.batch([
   env.DB.prepare('INSERT INTO trust_report_decisions(request_id,decision,reason,reviewed_by,reviewed_name,reviewed_at,expires_at) VALUES(?,?,?,?,?,?,?)')
    .bind(id,decision,reason,actor.id,actor.name,now.toISOString(),expires),
   ...(token?[env.DB.prepare('UPDATE trust_report_credentials SET grant_hash=? WHERE request_id=?').bind(await tokenDigest(token),id)]:[]),
   auditStatement(env,actor,'trust.report-'+decision,id,now,'succeeded','Receipt '+row.receipt_id,{reason,revision:row.sha256}),
  ])
 }catch(error) {
  if(await env.DB.prepare('SELECT 1 FROM trust_report_decisions WHERE request_id=?').bind(id).first())throw new Refusal('This report request already has a decision.',409)
  throw error
 }
 return token&&expires?{id,email:row.email,title:row.title,expires_at:expires,url:env.AUTH_ORIGIN+reportDownloadPath(row.report_id,token)}:{id,decision}
}

export async function revokeReport(env:Bindings,actor:Actor,id:string,now:Date) {
 const row=await env.DB.prepare(`SELECT d.revoked_at,t.sha256 FROM trust_report_decisions d
  JOIN trust_report_credentials c ON c.request_id=d.request_id
  JOIN trust_report_requests q ON q.id=d.request_id JOIN trust_reports t ON t.id=q.report_id
  WHERE d.request_id=? AND d.decision='approved' AND c.grant_hash IS NOT NULL`).bind(id).first<{revoked_at:string|null;sha256:string}>()
 if(!row)throw new Refusal('Report grant not found.',404)
 if(!row.revoked_at)await env.DB.batch([
  env.DB.prepare('UPDATE trust_report_decisions SET revoked_at=?,revoked_by=? WHERE request_id=? AND revoked_at IS NULL').bind(now.toISOString(),actor.id,id),
  env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,revision)
   SELECT ?,'owner',?,?,'trust.report-revoked',?,'succeeded','',?,? WHERE changes()=1`)
   .bind(crypto.randomUUID(),actor.id,actor.name,id,now.toISOString(),row.sha256),
 ])
 return {revoked:true}
}

export async function reportAccess(env:Bindings,id:string,token:string,clock:()=>Date,input?:Input) {
 const code=input?.request_code
 const codeHash=typeof code==='string'&&new RegExp('^'+reportSecret+'$').test(code.trim())?await tokenDigest(code.trim()):null
 const lookup=env.DB.prepare(`SELECT t.title,t.receipt_id,t.sha256,q.id AS request_id,d.expires_at,d.revoked_at,
  (c.request_hash=?) AS code_matches,(${eligible} AND ${publicEnabled}) AS available
  ${publishedReports} JOIN trust_report_requests q ON q.report_id=t.id
  JOIN trust_report_decisions d ON d.request_id=q.id JOIN trust_report_credentials c ON c.request_id=q.id
  WHERE t.id=? AND c.grant_hash=? AND d.decision='approved'`).bind(codeHash,id,await tokenDigest(token))
 type Access = Pick<Report,'title'|'receipt_id'|'sha256'>&{request_id:string;expires_at:string;revoked_at:string|null;code_matches:number|null;available:number}
 const row=await lookup.first<Access>()
 if(!row)throw unavailable()
 const active=(grant:Access|null)=>grant?.available&&!grant.revoked_at&&clock().getTime()<Date.parse(grant.expires_at)
 const actor={id:row.request_id,name:'Report prospect',kind:'token' as const}
 const log=(outcome:'succeeded'|'refused')=>auditStatement(env,actor,'trust.report-download',id,clock(),outcome,'Receipt '+row.receipt_id,{revision:row.sha256}).run()
 const refuse=async()=>{if(input)await log('refused');throw unavailable()}
 if(!active(row))return refuse()
 if(!input)return {title:row.title}
 if(!row.code_matches)return refuse()
 const original=await receipt(env,row.receipt_id)
 const bytes=original?.sha256===row.sha256?await storedBytes(env,original):null
 if(!bytes||!active(await lookup.first<Access>()))return refuse()
 await log('succeeded')
 // An owner can revoke access while the file or audit event is being read.
 if(!active(await lookup.first<Access>()))return refuse()
 return new Response(bytes,{headers:{...safeHeaders,'content-type':'application/pdf',
  'content-disposition':'attachment; filename="soc-2-report.pdf"','content-length':String(bytes.byteLength),
  'content-security-policy':"default-src 'none'; sandbox"}})
}
