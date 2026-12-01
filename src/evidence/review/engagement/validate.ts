import {fail} from '../../archive/format'
import {seededReviewIds} from './access-sampling'
import {pages,staged,type Store} from '../../archive/registry'
export async function validateEngagements(env:Store,id:string){
 const t=(name:string)=>staged(id,name)
 const bad=await env.DB.prepare(`SELECT 1 FROM ${t('audit_submissions')} s JOIN ${t('audit_requests')} q ON q.id=s.request_id JOIN ${t('audit_engagements')} e ON e.id=q.engagement_id JOIN ${t('receipts')} r ON r.id=s.receipt_id JOIN ${t('requirements')} x ON x.id=r.requirement_id WHERE x.control_id<>q.control_id OR r.covered_from<e.period_from OR r.covered_to>e.period_to LIMIT 1`).first()
 if(bad)fail('Auditor submission contradicts retained engagement scope or period.')
 const closed=await env.DB.prepare(`SELECT 1 FROM ${t('audit_requests')} q WHERE q.closed_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM ${t('audit_decisions')} d WHERE d.request_id=q.id AND d.state='accepted' AND d.revision=(SELECT MAX(x.revision) FROM ${t('audit_decisions')} x WHERE x.request_id=q.id) AND d.submission_id=(SELECT s.id FROM ${t('audit_submissions')} s WHERE s.request_id=q.id ORDER BY s.revision DESC LIMIT 1)) LIMIT 1`).first()
 if(closed)fail('Closed auditor request has no acceptance of its latest submission.')
}

export async function validateAccessSampling(env:Store,id:string){
 const t=(name:string)=>staged(id,name)
 const populations=t('audit_access_populations'), selections=t('audit_access_selections'), links=t('audit_access_sample_requests')
 const invalid=await env.DB.prepare(`SELECT 1 FROM ${populations} p JOIN ${t('audit_engagements')} e ON e.id=p.engagement_id
  WHERE json_type(p.records_json)<>'array' OR json_type(p.gaps_json)<>'array' OR json_array_length(p.records_json)>250
   OR (json_array_length(p.gaps_json)=0 AND (json_array_length(p.records_json)=0 OR p.retrieved_at<strftime('%Y-%m-%dT00:00:00.000Z',e.period_to,'+1 day')))
   OR EXISTS(SELECT 1 FROM json_each(p.records_json) member
    LEFT JOIN ${t('access_reviews')} r ON r.id=json_extract(member.value,'$.id')
    WHERE r.id IS NULL OR r.completed_at IS NULL OR r.completed_at IS NOT json_extract(member.value,'$.completed_at')
     OR r.name IS NOT json_extract(member.value,'$.name')
     OR r.period_from IS NOT json_extract(member.value,'$.period_from') OR r.period_to IS NOT json_extract(member.value,'$.period_to')
     OR r.completed_at<e.period_from||'T00:00:00.000Z' OR r.completed_at>=strftime('%Y-%m-%dT00:00:00.000Z',e.period_to,'+1 day')
     OR r.completed_at>p.retrieved_at OR json_type(member.value,'$.sources') IS NOT 'array')
   OR (SELECT COUNT(DISTINCT json_extract(member.value,'$.id')) FROM json_each(p.records_json) member)<>json_array_length(p.records_json)
  LIMIT 1`).first()
 if(invalid)fail('Access-review population contradicts its completion register or engagement period.')
 const invalidSelection=await env.DB.prepare(`SELECT 1 FROM ${selections} s JOIN ${populations} p ON p.id=s.population_id
  WHERE json_array_length(p.gaps_json)<>0 OR s.selected_at<p.retrieved_at
   OR s.sample_size<>(SELECT count(*) FROM ${links} l WHERE l.population_id=s.population_id)
   OR EXISTS(SELECT 1 FROM ${links} l JOIN ${t('audit_requests')} r ON r.id=l.request_id
    WHERE l.population_id=s.population_id AND (l.position>s.sample_size OR r.engagement_id<>p.engagement_id OR r.created_by<>s.auditor_id
     OR NOT EXISTS(SELECT 1 FROM json_each(p.records_json) m WHERE json_extract(m.value,'$.id')=l.review_id)))
  LIMIT 1`).first()
 if(invalidSelection)fail('Access-review selection contradicts its population or request links.')
 for await(const page of pages(env,'audit_access_selections',selections)) for(const record of page){
  const selection=record as {population_id:string;seed:string;sample_size:number}
  const row=await env.DB.prepare(`SELECT records_json FROM ${populations} WHERE id=?`).bind(selection.population_id).first<{records_json:string}>()
  const requests=await env.DB.prepare(`SELECT review_id FROM ${links} WHERE population_id=? ORDER BY position`).bind(selection.population_id).all<{review_id:string}>()
  const expected=await seededReviewIds(selection.seed,(JSON.parse(row!.records_json) as {id:string}[]).map(review=>review.id),selection.sample_size)
  if(expected.some((review,index)=>review!==requests.results[index]?.review_id))fail('Access-review sample cannot be reproduced from its recorded seed.')
 }
}
