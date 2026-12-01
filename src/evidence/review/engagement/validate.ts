import {fail} from '../../archive/format'
import {fullSampling,recordLimit,reviewSources,samplingQuery,samplingSource,seededReviewIds} from './access-sampling'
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
 const restricted=await env.DB.prepare(`SELECT 1 FROM ${t('audit_access_sampling')} d WHERE NOT ${fullSampling('d.engagement_id',t('audit_review_settings'))} LIMIT 1`).first()
 if(restricted)fail('Restricted engagements cannot authorize access-review sampling.')
 const from="e.period_from||'T00:00:00.000Z'", to="strftime('%Y-%m-%dT00:00:00.000Z',e.period_to,'+1 day')"
 const inWindow=`r.completed_at>=${from} AND r.completed_at<${to} AND r.completed_at<=p.retrieved_at`
 const sources=reviewSources(t('access_review_items'),'r.id','p.retrieved_at')
 const invalid=await env.DB.prepare(`SELECT 1 FROM ${populations} p JOIN ${t('audit_engagements')} e ON e.id=p.engagement_id
  WHERE p.source<>? OR p.source_query<>? OR json_array_length(p.records_json)>?
   OR p.retrieved_at IS NOT strftime('%Y-%m-%dT%H:%M:%fZ',p.retrieved_at)
   OR EXISTS(SELECT 1 FROM json_each(p.gaps_json) gap WHERE gap.type<>'text' OR gap.value='')
   OR (json_array_length(p.gaps_json)=0 AND (json_array_length(p.records_json)=0 OR p.retrieved_at<${to}
    OR json_array_length(p.records_json)<>(SELECT count(*) FROM ${t('access_reviews')} r WHERE ${inWindow})))
   OR EXISTS(SELECT 1 FROM json_each(p.records_json) member
    LEFT JOIN ${t('access_reviews')} r ON r.id=json_extract(p.records_json,member.fullkey||'.id')
    WHERE r.id IS NULL OR r.completed_at IS NULL OR NOT (${inWindow})
     OR CASE WHEN member.type='object' THEN json_remove(json(member.value),'$.id','$.name','$.period_from','$.period_to','$.completed_at','$.sources')<>'{}'
      OR r.completed_at IS NOT json_extract(member.value,'$.completed_at')
      OR r.name IS NOT json_extract(member.value,'$.name')
      OR r.period_from IS NOT json_extract(member.value,'$.period_from')
      OR r.period_to IS NOT json_extract(member.value,'$.period_to')
      OR ${sources} IS NOT json_extract(member.value,'$.sources') ELSE 1 END)
   OR (SELECT COUNT(DISTINCT json_extract(p.records_json,member.fullkey||'.id')) FROM json_each(p.records_json) member)<>json_array_length(p.records_json)
  LIMIT 1`).bind(samplingSource,samplingQuery,recordLimit).first()
 if(invalid)fail('Access-review population contradicts its completion register or engagement period.')
 const invalidSelection=await env.DB.prepare(`SELECT 1 FROM ${selections} s JOIN ${populations} p ON p.id=s.population_id
  WHERE json_array_length(p.gaps_json)<>0 OR s.selected_at<p.retrieved_at
   OR s.sample_size<>(SELECT count(*) FROM ${links} l WHERE l.population_id=s.population_id)
   OR EXISTS(SELECT 1 FROM ${links} l JOIN ${t('audit_requests')} r ON r.id=l.request_id
    WHERE l.population_id=s.population_id AND (l.position>s.sample_size OR r.engagement_id<>p.engagement_id OR r.created_by<>s.auditor_id OR r.created_at<>s.selected_at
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
