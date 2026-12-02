import type { Bindings } from '../../../auth.server'
import { sha256 } from '../base/provenance/identity'
import type { D1Sql } from '../base/d1/types'
import { targetId } from '../plan'
import type { Review } from '../types'
import { emailKey } from './check'
import type { SourceRow } from './classes'

export type AccessDecision =
 | { state: 'history-only' | 'already-active'; reason: string }
 | { state: 'member'; email: string; name: string; personId: string | null }
 | { state: 'subscribed'; email: string; created: string; categories: { slug: string; name: string }[] }
const history = (reason: string): AccessDecision => ({ state: 'history-only', reason })
const field = (row: SourceRow) => row.fields as Record<string, unknown>

export async function vantaAccess(env: Bindings, rows: SourceRow[]) {
 const candidates = rows.filter(r => r.verdict === 'admit' && ['user', 'subscriber'].includes(r.type))
 const decisions = new Map<string, AccessDecision>()
 if (!candidates.length) return decisions
 const [operators, subscribers, people] = await Promise.all([
  env.DB.prepare('SELECT email,role,status FROM oa_operators').all<{ email: string; role: string; status: string }>(),
  env.DB.prepare('SELECT email FROM trust_subscribers').all<{ email: string }>(),
  env.DB.prepare('SELECT p.email,d.person_id FROM people p LEFT JOIN people_departures d ON d.person_id=p.id').all<{ email: string; person_id: string | null }>(),
 ])
 const byOperator = new Map(operators.results.map(row => [emailKey(row.email), row]))
 const bySubscriber = new Set(subscribers.results.map(row => emailKey(row.email)))
 const departures = new Set(people.results.filter(row => row.person_id).map(row => emailKey(row.email)))
 const knownPeople = new Set(people.results.map(row => emailKey(row.email)))
 const personnel = rows.filter(row => row.type === 'person' && row.verdict === 'admit').map(field)
 const unavailable = new Set(personnel.filter(person => ['FORMER', 'INACTIVE', 'UPCOMING'].includes(String(person.employment_status))).flatMap(person => [(person.source_record as Record<string, unknown>).userId, emailKey(String(person.email))]))
 const frequency = new Map<string, number>()
 for (const row of candidates) {
  const key = row.type + ':' + emailKey(String(field(row).email))
  frequency.set(key, (frequency.get(key) ?? 0) + 1)
 }
 for (const row of candidates) {
  const f = field(row), email = emailKey(String(f.email)), key = row.type + ':' + row.id
  let decision: AccessDecision
  if (frequency.get(row.type + ':' + email)! > 1) decision = history('Several source records share this email. Resolve the access conflict at the source before importing access.')
  else if (row.type === 'user') {
   const existing = byOperator.get(email)
   if (f.isActive !== true || unavailable.has(row.id) || unavailable.has(email) || departures.has(email)) decision = history('The source account is inactive or the personnel record is former, inactive, upcoming or departed.')
   else if (existing?.status === 'active') decision = { state: 'already-active', reason: 'Existing active Evidence access is preserved with its current role.' }
   else if (existing) decision = history('An existing Evidence account is inactive or invited. The import does not change it.')
   else decision = { state: 'member', email, name: String(f.displayName), personId: knownPeople.has(email) ? null : targetId('vanta', 'person', email) }
  } else if (f.isEmailVerified !== true) decision = history('Vanta does not report this subscriber email as verified.')
  else if (bySubscriber.has(email)) decision = history('Evidence already has a subscriber record. Its current consent and any withdrawal are preserved.')
  else {
   const center = String(f.trustCenter)
   const groups = new Map((f.groups as { id: string; name: string }[]).map(group => [group.id, group.name]))
   const category = (id: string | null, name: string) => ({ slug: 'vanta-' + sha256(JSON.stringify([center, id])).slice(0, 24), name })
   decision = { state: 'subscribed', email, created: String(f.creationDate), categories: [
    category(null, 'Vanta · ' + center + ' · all subscribers'),
    ...[...groups].map(([id, name]) => category(id, 'Vanta · ' + center + ' · ' + name)),
   ] }
  }
  decisions.set(key, decision)
 }
 return decisions
}

const sql = (sql: string, ...params: unknown[]): D1Sql => ({ sql, params })
const consentReason = (id: string) => 'Verified by Vanta, carried on owner approval from import ' + id

export function writeVantaAccess(id: string, review: Pick<Review, 'id' | 'actor_id' | 'actor_name' | 'staged_at'>, access: AccessDecision): D1Sql[] {
 if (access.state === 'member') return [
  ...(access.personId ? [sql("INSERT INTO people(id,name,email,kind,created_at,created_by) VALUES(?,?,?,'other',?,?)", access.personId, access.name, access.email, review.staged_at, review.actor_id)] : []),
  sql("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,'member',CASE WHEN EXISTS(SELECT 1 FROM people p JOIN people_departures d ON d.person_id=p.id WHERE p.email=?) THEN NULL ELSE 'active' END,?)", id, access.email, access.name, access.email, Date.parse(review.staged_at)),
 ]
 if (access.state === 'subscribed') {
  const categories = JSON.stringify(access.categories), reason = consentReason(review.id)
  return [
   sql('INSERT INTO trust_subscribers(id,email,created_at) VALUES(?,?,?)', id, access.email, access.created),
   sql("INSERT INTO trust_categories(slug,name,created_by,created_at) SELECT value->>'slug',value->>'name',?,? FROM json_each(?) WHERE 1 ON CONFLICT(slug) DO NOTHING", review.actor_id, review.staged_at, categories),
   sql("INSERT INTO trust_subscriptions(subscriber_id,category,state,source,reason,confirmed_at,updated_at) SELECT ?,value->>'slug','active','owner-added',?,?,? FROM json_each(?)", id, reason, review.staged_at, review.staged_at, categories),
   sql("INSERT INTO trust_consent_events(id,subscriber_id,category,action,source,reason,actor_id,actor_name,at) SELECT lower(hex(randomblob(16))),?,value->>'slug','subscribed','vanta-import',?,?,?,? FROM json_each(?)", id, reason, review.actor_id, review.actor_name, review.staged_at, categories),
  ]
 }
 return []
}

export function removeVantaAccess(id: string): D1Sql[] {
 return [
  sql("UPDATE oa_operators SET status='inactive',version=version+1 WHERE id=? AND role='member' AND status='active' AND version=1 AND EXISTS(SELECT 1 FROM import_active WHERE kind='record' AND id=? AND json_extract(value_json,'$.access.state')='member')", id, id),
  sql(`UPDATE trust_subscriptions SET state='unsubscribed',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
   WHERE subscriber_id=? AND state='active' AND source='owner-added' AND EXISTS(SELECT 1 FROM import_active
   WHERE kind='record' AND id=? AND json_extract(value_json,'$.access.state')='subscribed'
   AND reason='Verified by Vanta, carried on owner approval from import '||json_extract(value_json,'$.review_id')
   AND updated_at=json_extract(value_json,'$.received_at'))`, id, id),
 ]
}

export async function liveVantaAccess(env: Bindings, review: string) {
 const { results } = await env.DB.prepare(`SELECT
  a.id, json_extract(a.value_json,'$.type') AS type,
  json_extract(a.value_json,'$.source_id') AS source_id,
  json_extract(a.value_json,'$.access') AS decision,
  CASE WHEN o.status='active' THEN 1 ELSE 0 END AS active_member,
  (SELECT COUNT(*) FROM trust_subscriptions t JOIN trust_subscribers s ON s.id=t.subscriber_id
   WHERE t.subscriber_id=a.id AND t.state='active' AND s.unsubscribed_at IS NULL) AS active_categories
 FROM import_additions a
 LEFT JOIN oa_operators o ON o.id=a.id OR (json_extract(a.value_json,'$.access.state')='already-active'
  AND o.email=lower(trim(json_extract(a.value_json,'$.fields.email'))))
 WHERE a.review_id=? AND a.kind='record' AND json_type(a.value_json,'$.access') IS NOT NULL
 ORDER BY type,source_id`).bind(review).all<{ id: string; type: string; source_id: string; decision: string; active_member: number; active_categories: number }>()
 return results.map(row => ({ ...row, decision: JSON.parse(row.decision) as AccessDecision }))
}
