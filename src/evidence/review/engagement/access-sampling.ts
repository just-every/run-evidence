import type { Bindings } from '../../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../../door'
import { validDate } from '../../model'
import { Refusal } from '../../upload'
import { requireCapability } from '../../archive/capabilities'
import { settingsFor } from './sharing'
import { rows, type Engagement } from './storage'

interface Defaults { control_id: string; owner_person_id: string; due_date: string }
interface ReviewRecord {
 id: string
 name: string
 period_from: string
 period_to: string
 completed_at: string
 sources: { ref: string; provenance: string; upload_id: string | null }[]
}
interface PopulationRow { id: string; retrieved_at: string; source: string; source_query: string; auditor_id: string; gaps_json: string; records_json: string }
interface Selection { id: string; seed: string; algorithm: string; sample_size: number; selected_at: string; auditor_id: string }
interface SampleRequest { review_id: string; request_id: string; position: number }
interface Auditor extends Actor { email: string; sessionId: string }

export const recordLimit = 250
export const sampleLimit = 25
export const samplingAlgorithm = 'sha256-seed-record-v1'
export const samplingSource = 'Evidence access-review completion register'
export const samplingQuery = 'Access reviews by completion time, from UTC start inclusive to UTC end exclusive, as of retrieval.'
const openGrant = `EXISTS(SELECT 1 FROM audit_engagements e JOIN audit_grants g ON g.engagement_id=e.id
 WHERE e.id=? AND e.closed_at IS NULL AND g.email=? AND g.revoked_at IS NULL AND g.expires_at>?)
 AND EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id JOIN audit_identities a ON a.email=o.email
 WHERE s.id=? AND s.revoked_at IS NULL AND s.expires_at>? AND o.status='active' AND o.version=s.operator_version AND o.role='member' AND o.email=?)`
const grantValues = (e: Engagement, auditor: Auditor, now: Date) => [e.id, auditor.email, now.toISOString(), auditor.sessionId, Date.now(), auditor.email] as const

export const fullSampling = (engagementId: string, settingsTable = 'audit_review_settings') =>
 `NOT EXISTS(SELECT 1 FROM ${settingsTable} settings WHERE settings.engagement_id=${engagementId} AND settings.detail_level='Restricted')`
export const samplingDefaults = (env: Bindings, e: Engagement) => env.DB.prepare(
 `SELECT control_id,owner_person_id,due_date FROM audit_access_sampling d WHERE engagement_id=? AND ${fullSampling('d.engagement_id')}`,
).bind(e.id).first<Defaults>()
export const currentRequestOwners = (env: Bindings) => rows<{ id: string; name: string }>(env, 'SELECT id,name FROM people p WHERE NOT EXISTS(SELECT 1 FROM people_departures d WHERE d.person_id=p.id) ORDER BY name,id')
const currentOwner = 'EXISTS(SELECT 1 FROM people p WHERE p.id=? AND NOT EXISTS(SELECT 1 FROM people_departures d WHERE d.person_id=p.id))'

export async function configureAccessSampling(env: Bindings, e: Engagement, input: Input, actor: Actor, now: Date) {
 await requireCapability(env, 'shares')
 if ((await settingsFor(env, e)).detail_level === 'Restricted') throw new Refusal('Access-review sampling requires Full detail for evidence requests.', 409)
 const control = text(input, 'control_id'), person = text(input, 'owner_person_id'), due = text(input, 'due_date')
 const reason = text(input, 'reason', 1000)
 if (!validDate(due)) throw new Refusal('Choose a valid request due date.')
 if (!await env.DB.prepare('SELECT 1 FROM audit_scope WHERE engagement_id=? AND control_id=?').bind(e.id, control).first()) throw new Refusal('Choose a control in the engagement scope.')
 const update = env.DB.prepare(`INSERT INTO audit_access_sampling(engagement_id,control_id,owner_person_id,due_date)
  SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_engagements WHERE id=? AND closed_at IS NULL) AND ${currentOwner}
  ON CONFLICT(engagement_id) DO UPDATE SET control_id=excluded.control_id,owner_person_id=excluded.owner_person_id,due_date=excluded.due_date`).bind(e.id, control, person, due, e.id, person)
 const log = env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason)
  SELECT ?,'owner',?,?,'audit.access-sampling.configured',?,'succeeded','',?,? WHERE changes()=1`).bind(crypto.randomUUID(), actor.id, actor.name, e.id, now.toISOString(), reason)
 const [result] = await env.DB.batch([update, log])
 if (!result.meta.changes) throw new Refusal('Choose a current request owner on an open engagement.', 409)
 return { enabled: true }
}

export function completionWindow(e: Pick<Engagement, 'period_from' | 'period_to'>) {
 return { from: e.period_from + 'T00:00:00.000Z', to_exclusive: new Date(Date.parse(e.period_to + 'T00:00:00Z') + 86400000).toISOString() }
}

export function reviewSources(itemsTable: string, reviewId: string, cutoff: string) {
 return `(SELECT json_group_array(json_object('ref',source,'provenance',provenance,'upload_id',upload_id)) FROM
  (SELECT DISTINCT source,provenance,json_extract(attributes_json,'$.upload') AS upload_id
   FROM ${itemsTable} WHERE review_id=${reviewId} AND added_at<=${cutoff} ORDER BY source,provenance,upload_id))`
}

export async function generateAccessPopulation(env: Bindings, e: Engagement, auditor: Auditor, now: Date) {
 if (!await samplingDefaults(env, e)) throw new Refusal('Access-review sampling is not enabled for this engagement.', 404)
 const period = completionWindow(e), at = now.toISOString()
 const found = await rows<Omit<ReviewRecord, 'sources'> & { sources_json: string }>(env, `SELECT r.id,r.name,r.period_from,r.period_to,r.completed_at,
  ${reviewSources('access_review_items', 'r.id', '?3')} AS sources_json
  FROM access_reviews r WHERE r.completed_at>=?1 AND r.completed_at<?2 AND r.completed_at<=?3
  ORDER BY r.completed_at,r.id LIMIT ?`, period.from, period.to_exclusive, at, recordLimit + 1)
 const gaps: string[] = []
 if (at < period.to_exclusive) gaps.push('The engagement period is still open.')
 if (!found.length) gaps.push('The completion register has no matching records and does not establish complete coverage for an empty period.')
 if (found.length > recordLimit) gaps.push(`The register exceeds the ${recordLimit}-record snapshot limit.`)
 const records: ReviewRecord[] = found.slice(0, recordLimit).map(({ sources_json, ...review }) => ({ ...review, sources: JSON.parse(sources_json) }))
 const id = crypto.randomUUID(), snapshot = { id, retrieved_at: at, source: samplingSource, source_query: samplingQuery, auditor_id: auditor.id, gaps_json: JSON.stringify(gaps), records_json: JSON.stringify(records) }
 const insert = env.DB.prepare(`INSERT INTO audit_access_populations(id,engagement_id,retrieved_at,source,source_query,auditor_id,gaps_json,records_json)
  SELECT ?,?,?,?,?,?,?,? WHERE ${openGrant}`).bind(id, e.id, at, samplingSource, samplingQuery, auditor.id, snapshot.gaps_json, snapshot.records_json, ...grantValues(e, auditor, now))
 const [result] = await env.DB.batch([insert, populationAudit(env, e, auditor, now, 'audit.access-population.generated', 'audit_access_populations', id)])
 if (!result.meta.changes) throw new Refusal('Engagement access ended.', 409)
 return populationProjection(e, snapshot, null)
}

function populationAudit(env: Bindings, e: Engagement, auditor: Auditor, now: Date, action: string, table: 'audit_access_populations' | 'audit_access_selections', id: string) {
 return env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,revision)
  SELECT ?,'system',?,?,?,?, 'succeeded','Authenticated auditor',?,? WHERE EXISTS(SELECT 1 FROM ${table} WHERE id=?)`).bind(crypto.randomUUID(), auditor.id, auditor.name, action, e.id, now.toISOString(), id, id)
}

function populationProjection(e: Engagement, row: PopulationRow, selection: (Selection & { requests: SampleRequest[] }) | null) {
 const records: ReviewRecord[] = JSON.parse(row.records_json), gaps: string[] = JSON.parse(row.gaps_json)
 return { id: row.id, kind: 'access-review-completions', source: row.source, query: row.source_query, period: completionWindow(e), retrieved_at: row.retrieved_at,
  auditor_id: row.auditor_id, completeness: gaps.length ? 'incomplete' : 'complete', gaps, record_count: records.length, records, selection }
}

async function selectionOf(env: Bindings, populationId: string) {
 const selection = await env.DB.prepare('SELECT id,seed,algorithm,sample_size,selected_at,auditor_id FROM audit_access_selections WHERE population_id=?').bind(populationId).first<Selection>()
 if (!selection) return null
 return { ...selection, requests: await rows<SampleRequest>(env, 'SELECT review_id,request_id,position FROM audit_access_sample_requests WHERE population_id=? ORDER BY position', populationId) }
}

export async function accessPopulations(env: Bindings, e: Engagement, populationId?: string) {
 // One statement reads each selection and its links at the same snapshot.
 const found = await rows<PopulationRow & { selection_json: string | null }>(env, `SELECT p.*,
  (SELECT json_object('id',s.id,'seed',s.seed,'algorithm',s.algorithm,'sample_size',s.sample_size,'selected_at',s.selected_at,'auditor_id',s.auditor_id,
    'requests',(SELECT json_group_array(json_object('review_id',review_id,'request_id',request_id,'position',position))
      FROM (SELECT review_id,request_id,position FROM audit_access_sample_requests WHERE population_id=p.id ORDER BY position)))
   FROM audit_access_selections s WHERE s.population_id=p.id) AS selection_json
  FROM audit_access_populations p WHERE p.engagement_id=? AND ${fullSampling('p.engagement_id')}${populationId ? ' AND p.id=?' : ''}
  ORDER BY p.retrieved_at,p.id`, e.id, ...(populationId ? [populationId] : []))
 return found.map(row => populationProjection(e, row, row.selection_json ? JSON.parse(row.selection_json) : null))
}

async function populationOf(env: Bindings, e: Engagement, id: string) {
 const row = await env.DB.prepare(`SELECT p.* FROM audit_access_populations p WHERE id=? AND engagement_id=? AND ${fullSampling('p.engagement_id')}`).bind(id, e.id).first<PopulationRow>()
 if (!row) throw new Refusal('Access-review population not found.', 404)
 return populationProjection(e, row, null)
}

export async function seededReviewIds(seed: string, ids: string[], size: number) {
 const encoder = new TextEncoder()
 const ranked = await Promise.all(ids.map(async id => ({
  id, hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([seed, id])))), byte => byte.toString(16).padStart(2, '0')).join(''),
 })))
 ranked.sort((a, b) => a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
 return ranked.slice(0, size).map(row => row.id)
}

function sameSelection(selection: NonNullable<Awaited<ReturnType<typeof selectionOf>>>, seed: string, size: number) {
 if (selection.seed !== seed || selection.sample_size !== size) throw new Refusal('This snapshot already has a recorded sample. Generate a new snapshot to make another selection.', 409)
 return selection
}

export async function selectAccessSample(env: Bindings, e: Engagement, id: string, input: Input, auditor: Auditor, now: Date) {
 const population = await populationOf(env, e, id)
 if (population.completeness !== 'complete') throw new Refusal('The access-review population is incomplete.', 409)
 const seed = text(input, 'seed', 200), rawSize = text(input, 'sample_size', 2), size = Number(rawSize)
 if (!/^[1-9][0-9]*$/.test(rawSize) || size > sampleLimit || size > population.record_count) throw new Refusal(`Choose a sample size from 1 to ${sampleLimit}, within the population count.`)
 const previous = await selectionOf(env, id)
 if (previous) return sameSelection(previous, seed, size)
 const selectionId = crypto.randomUUID(), at = now.toISOString(), reviews = await seededReviewIds(seed, population.records.map(record => record.id), size)
 const selection = env.DB.prepare(`INSERT INTO audit_access_selections(population_id,id,seed,algorithm,sample_size,selected_at,auditor_id)
  SELECT ?,?,?,?,?,?,? WHERE ${openGrant} AND EXISTS(SELECT 1 FROM audit_access_sampling d WHERE d.engagement_id=? AND
   NOT EXISTS(SELECT 1 FROM people_departures WHERE person_id=d.owner_person_id))
  ON CONFLICT(population_id) DO NOTHING`).bind(id, selectionId, seed, samplingAlgorithm, size, at, auditor.id, ...grantValues(e, auditor, now), e.id)
 const statements = [selection, populationAudit(env, e, auditor, now, 'audit.access-sample.selected', 'audit_access_selections', selectionId)]
 for (const [index, reviewId] of reviews.entries()) {
  const requestId = crypto.randomUUID(), title = 'Access-review evidence · ' + population.records.find(record => record.id === reviewId)!.name
  statements.push(env.DB.prepare(`INSERT INTO audit_requests(id,engagement_id,control_id,title,owner_person_id,due_date,created_by,created_at)
   SELECT ?,engagement_id,control_id,?,owner_person_id,due_date,?,? FROM audit_access_sampling WHERE engagement_id=? AND EXISTS(SELECT 1 FROM audit_access_selections WHERE id=?)`).bind(requestId, title, auditor.id, at, e.id, selectionId))
  statements.push(env.DB.prepare(`INSERT INTO audit_access_sample_requests(population_id,review_id,request_id,position)
   SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_access_selections WHERE id=?)`).bind(id, reviewId, requestId, index + 1, selectionId))
 }
 const [result] = await env.DB.batch(statements)
 const recorded = await selectionOf(env, id)
 if (recorded) return sameSelection(recorded, seed, size)
 if (!result.meta.changes) throw new Refusal('Engagement access ended or the owner needs to assign a current request owner.', 409)
 throw new Error('Sample selection unavailable.')
}

export async function refuseAccessNonOccurrence(env: Bindings, e: Engagement, id: string, auditor: Auditor, now: Date): Promise<never> {
 const population = await populationOf(env, e, id)
 const reason = population.completeness === 'incomplete' ? 'Incomplete coverage cannot establish a non-occurrence.' : 'A populated register cannot establish a non-occurrence.'
 await auditStatement(env, { ...auditor, kind: 'system' }, 'audit.access-population.non-occurrence', e.id, now, 'refused', reason, { revision: id }).run()
 throw new Refusal(reason, 409)
}
