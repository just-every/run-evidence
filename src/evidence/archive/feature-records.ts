import { validateManifestArchive } from '../connect/manifest-archive'
import { sha,fail } from './format'
import { pages,staged,type Store } from './registry'
import { auditReportPassage, validateExtraction } from '../vendor/review-model'
import { validChoice } from '../answer/format'
import { publicBase } from '../net'
import { DAY } from '../remedy/storage'
import { severities } from '../tests/storage'
import { vectorIssueCategories, vectorIssueIdentifier, vectorIssueInstant } from '../work/vector'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const nonempty = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const instant = (v: unknown): v is string => nonempty(v) && vectorIssueInstant(v) === v
const severity = (v: unknown) => (severities as readonly unknown[]).includes(v)
async function validateVectorIssues(env: Store, id: string) {
 const sources = staged(id, 'vector_issue_sources'), issues = staged(id, 'vector_security_issues')
 for await (const rows of pages(env, 'vector_issue_sources', sources)) for (const row of rows) {
  let base = ''
  try { base = publicBase(row.api_base, '') } catch { fail('Invalid archived Vector address.') }
  if (!base || base !== row.api_base || !uuid.test(String(row.id)) || !uuid.test(String(row.revision)) ||
   !nonempty(row.workspace_id) || !nonempty(row.workspace_name)) fail('Invalid archived Vector source.')
  const selection = [row.project_id, row.project_name, row.label_id, row.label_name, row.read_id, row.read_at]
  if (selection.some(v => v !== null) && (!selection.every(nonempty) || !uuid.test(String(row.read_id)) || !instant(row.read_at))) fail('Invalid archived Vector selection.')
 }
 for await (const rows of pages(env, 'vector_security_issues', issues)) for (const row of rows) {
  if (!nonempty(row.id) || !vectorIssueIdentifier.test(String(row.identifier)) || !nonempty(row.title) || row.title.length > 1000 ||
   !nonempty(row.status) || !vectorIssueCategories.includes(String(row.category)) || !severity(row.severity) ||
   !uuid.test(String(row.read_id)) || !instant(row.created_at) || !instant(row.due_at) || !Number.isInteger(row.sla_days) ||
   Date.parse(row.due_at) - Date.parse(row.created_at) !== Number(row.sla_days) * DAY) fail('Invalid archived Vector issue or SLA deadline.')
  if (row.category === 'completed' ? !instant(row.resolved_at) || row.resolved_at < row.created_at : row.resolved_at !== null) fail('Invalid archived Vector resolution.')
  const history = JSON.parse(String(row.history_json))
  if (!Array.isArray(history) || !history.every(event => event && instant(event.at) &&
   (event.kind === 'resolved in tracker' || event.kind === 'reopen observed' ||
    (event.kind === 'priority changed' && severity(event.from) && severity(event.to) && event.from !== event.to &&
     instant(event.previous_due_at) && instant(event.due_at))))) fail('Invalid archived Vector issue history.')
  if (row.resolved_at && !history.some(event => event.kind === 'resolved in tracker' && event.at === row.resolved_at)) fail('Archived Vector resolution is missing from its history.')
 }
 const policies = staged(id, 'sla_policies')
 if (await env.DB.prepare(`SELECT 1 FROM ${issues} i JOIN ${policies} p ON p.id=i.sla_policy_id
  WHERE p.category<>'security issue' OR p.severity<>i.severity OR p.days<>i.sla_days OR p.effective_at>i.created_at LIMIT 1`).first()) fail('Archived Vector issue contradicts its SLA policy.')
}
export async function validateFeatureRecords(env:Store,id:string) {
 await validateManifestArchive(env,id)
 await validateVectorIssues(env,id)
 const t=(name:string)=>staged(id,name)
 for(const [kind,table]of [['person','people'],['vendor','vendors'],['engagement','audit_engagements']])if(await env.DB.prepare(`SELECT 1 FROM ${t('privacy_exhibit_scopes')} s WHERE s.kind=? AND NOT EXISTS(SELECT 1 FROM ${t(table)} p WHERE p.id=s.subject_id) LIMIT 1`).bind(kind).first())fail('Invalid retained privacy classification subject.')
 for(const table of ['privacy_requests','vendor_document_reviews','questionnaire_drafts','tailoring_proposals'])for await(const rows of pages(env,table,t(table)))for(const r of rows){
  if(typeof r.snapshot_json!=='string'||await sha(new TextEncoder().encode(r.snapshot_json))!==r.snapshot_hash)fail('Retained review fingerprint does not match.')
  let value:any;try{value=JSON.parse(r.snapshot_json)}catch{fail('Invalid retained review JSON.')}
  if(table==='privacy_requests'){if(value.kind!==r.kind||value.subject!==r.subject_id||!['preview','pending','complete','partial'].includes(String(r.state)))fail('Invalid retained erasure scope.')}
  else if(table==='questionnaire_drafts') {
   const q=await env.DB.prepare(`SELECT questions_json,sha256 FROM ${t('questionnaires')} WHERE id=?`).bind(r.questionnaire_id).first<{questions_json:string;sha256:string}>()
   if(!q||JSON.stringify(value.questions)!==q.questions_json||value.template_sha256!==q.sha256||!Array.isArray(value.answers)||value.answers.length!==value.questions.length)fail('Questionnaire draft contradicts its retained template.')
   const stats={cited:0,flagged:0,conflicting:0,total:value.answers.length}
   for(const [i,a]of value.answers.entries()){
    if(a.id!==value.questions[i].id||!['cited','flagged','conflicting'].includes(a.state)||!Array.isArray(a.citations))fail('Invalid retained questionnaire answer.')
    if(a.document&&(value.questions[i].portal?.type!=='file'||a.state!=='cited'||a.citations.length!==1||a.citations[0].kind!=='exhibit'||a.citations[0].source_id!==a.document.receipt_id))fail('A portal document needs its exact exhibit citation and file field.')
    if(value.questions[i].portal?.type==='file'&&a.state==='cited'&&!a.document)fail('A cited portal file needs its approved original document.')
    stats[a.state as 'cited'|'flagged'|'conflicting']++
    if(a.state==='cited'&&(!a.citations.length||(a.mapping?(!validChoice(value.questions[i],a.answer)||a.mapping.value!==a.answer||a.mapping.format!==value.questions[i].format||(typeof a.mapping.reason!=='string'||!a.mapping.reason.trim())):a.answer!==a.citations.map((c:any)=>c.quote).join('\n\n')))||a.state!=='cited'&&a.answer!=='')fail('Uncited retained questionnaire answer.')
    for(const c of a.citations){
     let expected=''
     if(c.kind==='policy'){const p=await env.DB.prepare(`SELECT policy_id,body,body_sha256 FROM ${t('policy_revisions')} WHERE id=?`).bind(c.source_id).first<any>();if(!p||p.body_sha256!==c.revision||!p.body.includes(c.quote))fail('Invalid retained policy citation.');expected=`/app/policies/${p.policy_id}/revisions/${c.source_id}`}
     else if(c.kind==='observation'){const o=await env.DB.prepare(`SELECT test_id FROM ${t('observations')} WHERE id=?`).bind(c.source_id).first<any>();if(!o)fail('Missing retained observation citation.');expected='/app/tests/'+o.test_id}
     else if(c.kind==='audit-report'){
      const r=await env.DB.prepare(`SELECT r.vendor_id,r.document_id,r.snapshot_json,r.snapshot_hash FROM ${t('vendor_document_reviews')} r JOIN ${t('vendor_review_decisions')} d ON d.review_id=r.id AND d.decision='approved' AND d.snapshot_hash=r.snapshot_hash WHERE r.id=?`).bind(c.source_id).first<any>()
      if(!r)fail('Missing retained SOC report review.')
      const s=JSON.parse(r.snapshot_json),passage=auditReportPassage(s,c.quote)
      if(!passage||c.revision!==r.snapshot_hash+':'+s.document_sha256)fail('Invalid retained SOC report passage.')
      expected=`/app/vendors/${r.vendor_id}/document-reviews/${c.source_id}/pages/${passage.page}`
     }else if(c.kind==='approved-answer'){
      const id=c.source_id.slice(0,36),qid=c.source_id.slice(37),d=await env.DB.prepare(`SELECT d.questionnaire_id,d.snapshot_json,d.snapshot_hash FROM ${t('questionnaire_drafts')} d JOIN ${t('questionnaire_approvals')} a ON a.draft_id=d.id AND a.snapshot_hash=d.snapshot_hash WHERE d.id=?`).bind(id).first<any>()
      const a=d?JSON.parse(d.snapshot_json).answers.find((a:any)=>a.id===qid):null
      if(c.source_id[36]!==':'||!d||!a||a.state!=='cited'||!a.answer.includes(c.quote)||d.snapshot_hash!==c.revision)fail('Invalid retained approved-answer passage.')
      expected=`/app/questionnaires/${d.questionnaire_id}/drafts/${id}`
     }else if(c.kind==='exhibit'){const e=await env.DB.prepare(`SELECT r.sha256,e.filename,e.size,e.media_type FROM ${t('receipts')} r JOIN ${t('exhibits')} e ON e.id=r.exhibit_id WHERE r.id=?`).bind(c.source_id).first<any>();if(!e||c.quote!==e.filename||!a.document||a.document.receipt_id!==c.source_id||a.document.filename!==e.filename||a.document.sha256!==e.sha256||a.document.size!==e.size||a.document.media_type!==e.media_type)fail('Invalid retained portal document.');expected='/app/receipts/'+c.source_id}else fail('Unknown questionnaire citation kind.')
     if(c.href!==expected)fail('Questionnaire citation must use its exact owner source door.')
    }
   }
   if(JSON.stringify(stats)!==JSON.stringify(value.stats))fail('Questionnaire answer counts do not reconcile.')
  }else if(table==='tailoring_proposals'){
   if(!value.context||!value.context.requirement||value.context.requirement.id!==r.requirement_id||value.context.framework.id!==r.framework_id||await sha(new TextEncoder().encode(JSON.stringify(value.context)))!==value.context_hash||!Array.isArray(value.citations)||value.citations.length!==2)fail('Invalid retained tailoring context.')
   for(const [i,c]of value.citations.entries()){const q=i===0?value.context.requirement:value.context.material,framework=i===0?value.context.framework.id:value.context.material.framework_id;if(c.href!==`/app/frameworks/${framework}/requirements/${q.id}`||c.passage!==(q.description||q.title)||c.kind!==(i===0?'contract-promise':'framework-requirement'))fail('Invalid retained tailoring source door.')}
   if(value.mapping.requirement_id!==r.requirement_id||value.mapping.control_id!==value.context.control.id||value.policy_diff.before!==value.context.policy.body)fail('Tailoring proposal contradicts its exact sources.')
  }else {
   try{validateExtraction(value)}catch{fail('Invalid page citation in retained vendor review.')}
   const doc=await env.DB.prepare(`SELECT sha256,vendor_id FROM ${t('vendor_documents')} WHERE id=?`).bind(r.document_id).first<{sha256:string;vendor_id:string}>()
   if(!doc||doc.vendor_id!==r.vendor_id||value.document_id!==r.document_id||value.document_sha256!==doc.sha256)fail('Vendor review contradicts original custody.')
  }
 }
 for(const [decision,proposal,key]of [['questionnaire_approvals','questionnaire_drafts','draft_id'],['tailoring_decisions','tailoring_proposals','proposal_id']])if(await env.DB.prepare(`SELECT 1 FROM ${t(decision)} d JOIN ${t(proposal)} p ON p.id=d.${key} WHERE d.snapshot_hash<>p.snapshot_hash LIMIT 1`).first())fail('Retained approval does not name its exact proposal.')
 if(await env.DB.prepare(`SELECT 1 FROM ${t('vendor_review_decisions')} d JOIN ${t('vendor_document_reviews')} r ON r.id=d.review_id WHERE d.snapshot_hash<>r.snapshot_hash LIMIT 1`).first())fail('Vendor decision does not approve its exact proposal.')
 if(await env.DB.prepare(`SELECT 1 FROM ${t('vendor_reassessments')} r
  JOIN ${t('vendor_approvals')} a ON a.id=r.prior_approval_id
  LEFT JOIN ${t('vendor_approvals')} d ON d.id=r.decision_id
  WHERE a.vendor_id<>r.vendor_id OR a.decision NOT IN ('approved','conditional') OR a.decided_at>r.opened_at
   OR (r.kind='review_due' AND a.reassess_by>substr(r.opened_at,1,10))
   OR d.vendor_id<>r.vendor_id OR d.decided_at<r.opened_at LIMIT 1`).first())fail('Invalid retained vendor reassessment approval or decision.')
 if(await env.DB.prepare(`SELECT 1 FROM ${t('vendor_reassessments')} WHERE kind='review_due' GROUP BY prior_approval_id HAVING count(*)>1 LIMIT 1`).first())fail('Duplicate retained vendor review cycle.')
 if(await env.DB.prepare(`SELECT 1 FROM ${t('privacy_erased_exhibits')} e JOIN ${t('privacy_requests')} r ON r.id=e.request_id WHERE r.state NOT IN ('pending','complete','partial') OR
  (r.kind='exhibit' AND r.subject_id<>e.exhibit_id) OR
  (r.kind<>'exhibit' AND NOT EXISTS(SELECT 1 FROM json_each(r.snapshot_json,'$.items') item
   WHERE json_extract(item.value,'$.subject')=e.exhibit_id AND json_array_length(json_extract(item.value,'$.holds'))=0)) LIMIT 1`).first())fail('Invalid retained erasure tombstone.')
}
