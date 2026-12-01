// These core-registry tables first travel in portable v10 archives, never in
// the program-domain extension or the table gates of older archive versions.
// Consent, approvals, dated changes and delivery evidence travel in the portable archive.
// Bearer credentials and provider verification keys are installation-local. Restores
// require fresh owner grants and keys and the existing mail and shares capability reauthorization.
export const trustColumns = {
 trust_settings:['singleton','postal_address','notice_days','public_enabled','confirmations_enabled','updated_by','updated_name','updated_at'],
 trust_categories:['slug','name','created_by','created_at'],
 trust_subscribers:['id','email','created_at','unsubscribed_at'],
 trust_subscriptions:['subscriber_id','category','state','source','reason','confirmation_id','confirmed_at','updated_at'],
 trust_consent_events:['id','subscriber_id','category','action','source','reason','actor_id','actor_name','at'],
 trust_customer_grants:['id','subscriber_id','reason','approved_by','approved_name','approved_at','expires_at','revoked_at','revoked_by'],
 trust_updates:['id','category','title','body','visibility','drafted_by','drafted_name','drafted_at','approved_by','approved_name','approved_at','notification_approved','published_at','notification_started_at'],
 trust_grant_records:['grant_id','update_id','can_read','can_submit'],
 trust_submissions:['id','grant_id','update_id','body','submitted_at'],
 trust_subprocessor_changes:['id','update_id','subprocessor_id','action','name','purpose','data_categories','location','effective_on','notice_days','created_at'],
 trust_deliveries:['id','update_id','subscriber_id','kind','recipient','state','detail','provider','provider_message_id','queued_at','attempted_at','accepted_at','outcome_at','provider_event_at'],
 trust_delivery_events:['id','delivery_id','provider','event_id','fingerprint','conflict','state','detail','occurred_at','received_at'],
} as const
export const trustTables=Object.keys(trustColumns)
export const reportColumns = {
 trust_reports:['id','receipt_id','sha256','title','published_by','published_name','published_at'],
 trust_report_requests:['id','report_id','email','company','reason','requested_at'],
 trust_report_decisions:['request_id','decision','reason','reviewed_by','reviewed_name','reviewed_at','expires_at','revoked_at','revoked_by'],
} as const
export const reportTables=Object.keys(reportColumns)
export const trustControlColumns = {
 trust_control_categories:['id','name','published'],
 trust_control_tests:['category_id','test_id'],
} as const
export const trustControlTables = Object.keys(trustControlColumns)
export const trustLocal = {
 trust_report_credentials:['request_id','request_hash','grant_hash'],
 trust_credentials:['id','kind','subject_id','token_hash','created_at','expires_at','used_at'],
 trust_mail_webhooks:['provider','secret_ciphertext','secret_iv','updated_by','updated_at'],
} as const
