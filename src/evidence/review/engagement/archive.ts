export const accessSamplingColumns={
 audit_access_sampling:['engagement_id','control_id','owner_person_id','due_date'],
 audit_access_populations:['id','engagement_id','retrieved_at','source','source_query','auditor_id','gaps_json','records_json'],
 audit_access_selections:['population_id','id','seed','algorithm','sample_size','selected_at','auditor_id'],
 audit_access_sample_requests:['population_id','review_id','request_id','position'],
} as const
export const accessSamplingTables=Object.keys(accessSamplingColumns)
export const evidenceDecisionColumns={audit_evidence_decisions:['id','share_id','revision','state','reason','actor_id','actor_name','at'],audit_evidence_replies:['id','share_id','decision_id','revision','body','actor_id','actor_name','at']} as const
export const evidenceDecisionTables=Object.keys(evidenceDecisionColumns)
export const sharingColumns={audit_review_settings:['engagement_id','detail_level','hidden_attributes_json'],audit_evidence_shares:['id','engagement_id','kind','subject_id','revision','snapshot_json','shared_by','shared_at','reason','unshared_at','unshared_by','unshare_reason']} as const
export const sharingTables=Object.keys(sharingColumns)
export const auditColumns={"audit_engagements":["id","name","period_from","period_to","created_by","created_at","closed_at"],"audit_scope":["engagement_id","control_id"],"audit_identities":["email","created_by","created_at"],"audit_grants":["id","engagement_id","email","expires_at","created_by","created_at","revoked_at","reason"],"audit_requests":["id","engagement_id","control_id","title","owner_person_id","due_date","created_by","created_at","closed_at"],"audit_submissions":["id","request_id","receipt_id","revision","actor_id","actor_name","at"],"audit_comments":["id","request_id","body","actor_id","actor_name","actor_role","at"],"audit_decisions":["id","request_id","submission_id","revision","state","reason","actor_id","actor_name","at"],...sharingColumns,...evidenceDecisionColumns,...accessSamplingColumns} as const
export const auditTables=Object.keys(auditColumns)
