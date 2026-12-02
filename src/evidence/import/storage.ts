import type { Bindings } from '../../auth.server'
import { Refusal } from '../upload'
import { canonicalJson, sha256 } from './base/provenance/identity'
import { createD1ImportJob, planD1Import, readD1ImportJob } from './base/d1/jobs'
import { applyD1ImportBatches } from './base/d1/apply'
import { undoD1Import, rollbackD1Import } from './base/d1/reverse'
import { importContext } from './context'
import { importInputs, targetId } from './plan'
import { parseArchive } from './manifest'
import { bundleInputs, existingPeople, type BundleMapping } from './bundle/plan'
import { parseVantaPeople, VANTA_PEOPLE } from './bundle/vanta-people'
import { parseSprinto } from './bundle/sprinto'
import { parseBundle, VANTA_API, type ParsedBundle } from './bundle/parse'
import { parseVantaDocuments, VANTA_DOCUMENTS } from './bundle/vanta-documents'
import { vantaAccess } from './bundle/vanta-access'
import type { Provider } from './bundle/classes'
import type { Mapping, ReceiptValue, Review } from './types'
export type ImportSource = Provider | typeof VANTA_DOCUMENTS | typeof VANTA_PEOPLE
type Session={id:string;operatorId:string;operator:{displayName:string}}
export const reviews=async(env:Bindings)=>(await env.DB.prepare('SELECT * FROM import_reviews ORDER BY staged_at DESC,id').all<Review>()).results
export async function reviewById(env:Bindings,id:string,actor:string){const row=await env.DB.prepare('SELECT * FROM import_reviews WHERE id=?').bind(id).first<Review>();if(!row)throw new Refusal('Import not found.',404);if(row.actor_id!==actor)throw new Refusal('This import belongs to another owner identity and is retained as history.',403);return row}
export async function stage(env:Bindings,bytes:Uint8Array,session:Session,now:Date,source:ImportSource='Drata'){
 const documents=source===VANTA_DOCUMENTS
 if(source==='Vanta'){
  const prior=await env.DB.prepare("SELECT * FROM import_reviews WHERE actor_id=? AND archive_sha256=? AND json_extract(summary_json,'$.shape') IN ('vanta-api-pages',?) ORDER BY staged_at,id LIMIT 1").bind(session.operatorId,sha256(bytes),VANTA_API).first<Review>()
  if(prior){
   const retained=await readBytes(env,prior)
   if(JSON.parse(prior.summary_json).shape==='vanta-api-pages' || canonicalJson(parseBundle(retained,'Vanta').summary)!==prior.summary_json){
    throw new Refusal('Earlier Vanta review '+prior.id+' used a different inventory. Inspect its retained records and stage the missing or corrected resources in a new export.',409)
   }
   return prior
  }
 }
 const parsed=source==='Drata'?parseArchive(bytes):documents?parseVantaDocuments(bytes):source===VANTA_PEOPLE?parseVantaPeople(bytes):source==='Sprinto'?parseSprinto(bytes):parseBundle(bytes,source)
 const digest=parsed.summary.archive_sha256
 // Concurrent uploads of the same original by the same owner share its review.
 const reuseKey=documents?VANTA_DOCUMENTS:source===VANTA_PEOPLE?VANTA_PEOPLE:source==='Comp AI'?'comp-ai-source':source==='Sprinto'?'sprinto-source':source==='Vanta'?VANTA_API:null
 const id=reuseKey?targetId(session.operatorId,reuseKey,digest):crypto.randomUUID(),object_key='import-sources/'+id
 const written=await env.EXHIBITS.put(object_key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/octet-stream'}})
 if(!written&&!reuseKey)throw new Refusal('Source key conflict.',409)
 const stored=await env.EXHIBITS.get(object_key)
 if(!stored||stored.size!==bytes.length||sha256(new Uint8Array(await stored.arrayBuffer()))!==digest)throw new Refusal('Could not verify retained export.',503)
 await env.DB.prepare('INSERT INTO import_reviews(id,actor_id,actor_name,staged_at,object_key,archive_sha256,archive_size,summary_json) VALUES(?,?,?,?,?,?,?,?)'+(reuseKey?' ON CONFLICT(id) DO NOTHING':'')).bind(id,session.operatorId,session.operator.displayName,now.toISOString(),object_key,digest,bytes.length,canonicalJson(parsed.summary)).run()
 return reviewById(env,id,session.operatorId)
}
export const providerOf=(review:Review):Provider=>JSON.parse(review.summary_json).provider
export async function readBytes(env:Bindings,review:Review){
 const object=await env.EXHIBITS.get(review.object_key)
 if(!object)throw new Refusal('Retained export is unavailable. Import cannot continue.',410)
 const bytes=new Uint8Array(await object.arrayBuffer())
 if(bytes.length!==review.archive_size||sha256(bytes)!==review.archive_sha256)throw new Refusal('Retained export integrity mismatch.',409)
 return bytes
}
export async function readSource(env:Bindings,review:Review){return parseArchive(await readBytes(env,review))}
export async function readBundle(env:Bindings,review:Review):Promise<ParsedBundle>{
 const bytes=await readBytes(env,review),summary=JSON.parse(review.summary_json)
 return summary.shape===VANTA_PEOPLE?parseVantaPeople(bytes):summary.shape===VANTA_DOCUMENTS?parseVantaDocuments(bytes):summary.provider==='Sprinto'?parseSprinto(bytes):parseBundle(bytes,summary.provider,summary.shape==='vanta-api-pages')
}
export async function preparePlan(env:Bindings,review:Review,mapping:unknown,session:Session){
 const inputs=providerOf(review)==='Drata' ? importInputs(review,await readSource(env,review),mapping as Mapping[]) : await prepareBundle()
 async function prepareBundle(){
  const parsed=await readBundle(env,review)
  return bundleInputs(review,parsed,mapping as BundleMapping,await existingPeople(env),parsed.summary.shape===VANTA_API?await vantaAccess(env,parsed.rows,mapping as BundleMapping):new Map())
 }
 return planD1Import(inputs.source,inputs.mapping,importContext(env,review,session))
}
export async function saveMapping(env:Bindings,review:Review,mapping:unknown,session:Session){
 if(review.approved_at)throw new Refusal('Approved mappings are immutable.',409)
 const plan=await preparePlan(env,review,mapping,session)
 const result=await env.DB.prepare('UPDATE import_reviews SET mapping_json=?,fingerprint=? WHERE id=? AND approved_at IS NULL').bind(canonicalJson(mapping),plan.fingerprint,review.id).run()
 if(!result.meta.changes)throw new Refusal('Import already approved.',409)
 return{review:await reviewById(env,review.id,session.operatorId),counts:plan.counts,diagnostics:plan.diagnostics}
}
export async function commit(env:Bindings,review:Review,fingerprint:string,session:Session,now:Date){
 if(!review.mapping_json||!review.fingerprint||review.fingerprint!==fingerprint)throw new Refusal('Review the current mapping and submit its exact fingerprint.',409)
 if(review.job_id && [VANTA_API,VANTA_PEOPLE].includes(JSON.parse(review.summary_json).shape)){
  const job=await jobAction(env,review,session,'read')
  if(['completed','undone','rolled_back'].includes(job.state))return job
  return jobAction(env,review,session,'resume')
 }
 const plan=await preparePlan(env,review,JSON.parse(review.mapping_json),session)
 if(plan.fingerprint!==fingerprint)throw new Refusal('Import plan changed. Review it again.',409)
 // Write immutable R2 additions first. A failed DB publication can leave retained
 // unlinked bytes, never a receipt referring to unverified content.
 const parsed=providerOf(review)==='Drata'?await readSource(env,review):null
 for(const entry of plan.entries)for(const effect of entry.effects)if(effect.targetKind==='receipt'){
  const v=effect.value as unknown as ReceiptValue,bytes=parsed!.files.get(v.source_path)!
  await env.EXHIBITS.put(v.object_key,bytes,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/octet-stream'}})
  const stored=await env.EXHIBITS.get(v.object_key)
  if(!stored)throw new Refusal('Imported evidence bytes unavailable.',503)
  const actual=new Uint8Array(await stored.arrayBuffer());if(actual.length!==v.size||sha256(actual)!==v.sha256)throw new Refusal('Imported evidence digest mismatch.',409)
 }
 const approved=await env.DB.prepare('UPDATE import_reviews SET approved_at=COALESCE(approved_at,?) WHERE id=? AND fingerprint=? AND mapping_json=?').bind(now.toISOString(),review.id,fingerprint,review.mapping_json).run()
 if(!approved.meta.changes)throw new Refusal('Mapping changed before approval. Review it again.',409)
 const context=importContext(env,review,session,fingerprint),job=await createD1ImportJob(plan,context)
 await env.DB.prepare('UPDATE import_reviews SET job_id=? WHERE id=? AND (job_id IS NULL OR job_id=?)').bind(job.id,review.id,job.id).run()
 return applyD1ImportBatches(job.id,importContext(env,review,session,fingerprint))
}
export async function jobAction(env:Bindings,review:Review,session:Session,action:'read'|'resume'|'undo'){
 if(!review.job_id||!review.approved_at)throw new Refusal('No approved job for this import.',409)
 const context=importContext(env,review,session),job=await readD1ImportJob(review.job_id,context)
 if(action==='read')return job
 if(action==='undo')return ['completed','undoing','undone'].includes(job.state)?undoD1Import(job.id,importContext(env,review,session)):rollbackD1Import(job.id,importContext(env,review,session))
 if(['undoing','undone'].includes(job.state))return undoD1Import(job.id,importContext(env,review,session))
 if(['rolling_back','rolled_back'].includes(job.state))return rollbackD1Import(job.id,importContext(env,review,session))
 return applyD1ImportBatches(job.id,importContext(env,review,session))
}
