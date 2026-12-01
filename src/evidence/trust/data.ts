import type { Bindings } from '../../auth.server'
import { categories, settings, type CustomerGrant, type Delivery, type Update } from './model'
import { subscriberExport } from './subscribers'
import { subprocessorList } from './updates'
import { controlStatusSettings } from './control-status'
export async function trustOverview(env:Bindings,now:Date) {
 const [rules,categoryRows,updates,subscribers,customers,deliveries,subprocessors,webhooks,controlStatus]=await Promise.all([
  settings(env),categories(env),env.DB.prepare('SELECT * FROM trust_updates ORDER BY drafted_at DESC,rowid DESC').all<Update>(),subscriberExport(env),
  env.DB.prepare('SELECT g.*,s.email FROM trust_customer_grants g JOIN trust_subscribers s ON s.id=g.subscriber_id ORDER BY g.approved_at DESC,g.rowid DESC').all<CustomerGrant&{email:string}>(),
  env.DB.prepare('SELECT * FROM trust_deliveries ORDER BY queued_at DESC,rowid DESC LIMIT 200').all<Delivery>(),subprocessorList(env,now),
  env.DB.prepare('SELECT provider,updated_by,updated_at FROM trust_mail_webhooks ORDER BY provider').all(),
  controlStatusSettings(env),
 ])
 return {settings:rules,categories:categoryRows,updates:updates.results,...subscribers,customer_grants:customers.results,grant_records:(await env.DB.prepare('SELECT * FROM trust_grant_records ORDER BY grant_id,update_id').all<import('./grants').GrantRecord>()).results,deliveries:deliveries.results,subprocessors,webhooks:webhooks.results,control_status:controlStatus}
}
export async function publicFeed(env:Bindings,grantId:string|null,category:string|null,now:Date) {
 const rows=(await env.DB.prepare("SELECT id,category,title,body,visibility,approved_at,published_at FROM trust_updates WHERE published_at IS NOT NULL AND approved_at IS NOT NULL AND (visibility='public' OR EXISTS(SELECT 1 FROM trust_grant_records r JOIN trust_customer_grants g ON g.id=r.grant_id WHERE r.grant_id=? AND r.update_id=trust_updates.id AND r.can_read=1 AND g.revoked_at IS NULL AND g.expires_at>?)) AND (? IS NULL OR category=?) ORDER BY published_at DESC,rowid DESC").bind(grantId,now.toISOString(),category,category).all<Pick<Update,'id'|'category'|'title'|'body'|'visibility'|'approved_at'|'published_at'>>()).results
 return rows
}
