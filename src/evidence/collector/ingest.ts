import type { Bindings } from '../../auth.server'
import { runtimeBindings } from '../../auth.server'
import { auditStatement, json, uuid } from '../door'
import { boundedBody, Refusal } from '../upload'
import { upsertResources } from '../resources'
import { runForType } from '../tests/engine'
import { collectionContext } from '../connect/run-context'
import { collectionMinutes } from '../connect/interval'
import { authenticateCollector } from './storage'
import { collectorProfile, macProvider, validateReport } from './profile'

const latestRead = (env: Bindings, id: string) => env.DB.prepare(
 'SELECT MAX(started_at) AS at FROM collection_runs WHERE connection_id=? AND finished_at IS NOT NULL',
).bind(id).first<string>('at')
const olderRead = 'This source read was already recorded or is older than its history.'

// Receiving door for the reviewed collector only. Ordinary API tokens and
// owner cookies never acquire source-observation authority here.
export function collectorHandler(clock: () => Date) {
 return async (request: Request, original: Bindings): Promise<Response | null> => {
  const url = new URL(request.url), match = new RegExp(`^/collectors/(${uuid})/observations$`).exec(url.pathname)
  if (!match) return null
  const env = runtimeBindings(original), now = clock()
  if (url.origin !== env.AUTH_ORIGIN || request.headers.has('host') && request.headers.get('host')?.toLowerCase() !== url.host.toLowerCase() || request.headers.get('sec-fetch-site') === 'cross-site' || request.headers.has('origin') && request.headers.get('origin') !== env.AUTH_ORIGIN) return json({ error: 'Invalid collector origin.' }, 403)
  if (request.method !== 'POST') return json({ error: 'POST required.' }, 405)
  const authorization = request.headers.get('authorization')
  try {
   const row = await authenticateCollector(env, match[1], authorization)
   if (!row) throw new Refusal('Collector credential refused.', 401)
   if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Refusal('Send a JSON collector report.')
   let input: unknown
   try { input = JSON.parse(new TextDecoder().decode(await boundedBody(request, 8192))) } catch (e) { if (e instanceof Refusal) throw e; throw new Refusal('Invalid collector report JSON.') }
   const profile = collectorProfile(row.provider)!
   const { provider, resourceType, revision, schema, unsupported } = profile
   const source = { kind: 'source-observed' as const, ref: provider + ':' + row.id, label: row.label }
   if (JSON.parse(row.config_json).revision !== revision) throw new Refusal('Review and register the current collector profile before sending observations.', 409)
   const report = validateReport(profile, input, row.account, now)
   const previous = await latestRead(env, row.id)
   if (previous && report.observedAt <= previous) throw new Refusal(olderRead, 409)
   const run = crypto.randomUUID(), outcome = report.complete ? 'complete' : 'failed'
   const receivedAt = now.toISOString(), error = report.complete ? '' : profile.error
   const coverage = {
    context: await collectionContext(env, row),
    interval_minutes: collectionMinutes(row),
    attempt_started_at: report.observedAt,
    source_event_at: null,
    source_read_started_at: report.complete ? report.observedAt : null,
    cursor: null,
    received_at: receivedAt,
    resources_expected: 1,
    resources_read: report.complete ? 1 : 0,
    unsupported,
    ...(report.complete ? { source_read_at: report.observedAt, ...(provider === macProvider ? { filevault_enabled: report.attributes.filevault_enabled } : {}) } : {}),
   }
   // The probe has already run. Admit its terminal history and resource together.
   // A changed credential or history aborts the batch, including any resource writes.
   const guard = env.DB.prepare(`SELECT CASE WHEN
    EXISTS (SELECT 1 FROM connections WHERE id=? AND status='active' AND collector_token_hash=?)
    AND (SELECT MAX(started_at) FROM collection_runs WHERE connection_id=? AND finished_at IS NOT NULL) IS ?
    AND COALESCE((SELECT authorized_at IS NOT NULL FROM portable_capabilities
     WHERE capability='collections' AND subject IN (?,'*') ORDER BY subject=? DESC LIMIT 1), 1)
    THEN 1 ELSE json('Collector admission changed') END`)
    .bind(row.id, row.collector_token_hash, row.id, previous, row.id, row.id)
   const stamp = env.DB.prepare('UPDATE resources SET observed_at=? WHERE type=? AND source_ref=?')
    .bind(report.complete ? report.observedAt : null, resourceType, source.ref)
   const statements = [
    guard,
    stamp,
    env.DB.prepare("INSERT INTO collection_runs(id,connection_id,trigger,connector_revision,started_at,finished_at,outcome,coverage_json,error_code) VALUES(?,?,'manual',?,?,?,?,?,?)")
     .bind(run, row.id, revision, report.observedAt, receivedAt, outcome, JSON.stringify(coverage), error),
    report.complete
     ? env.DB.prepare("UPDATE connections SET last_attempt_at=?,last_success_at=?,last_error='' WHERE id=?").bind(receivedAt, report.observedAt, row.id)
     : env.DB.prepare('UPDATE connections SET last_attempt_at=?,last_error=? WHERE id=?').bind(receivedAt, profile.errorMessage, row.id),
    auditStatement(env, { id: 'system', name: 'Evidence collector', kind: 'system' }, 'collection.' + outcome, 'connection:' + row.id, now, report.complete ? 'succeeded' : 'failed', error),
   ]
   try {
    if (report.complete || provider === macProvider) {
     const attributes = report.complete ? report.attributes : {}
     await upsertResources(env, resourceType, schema, [{ uniqueId: row.id, displayName: row.label, attributes }], source, false, now, statements)
    } else await env.DB.batch(statements)
   } catch (error) {
    if (!await authenticateCollector(env, row.id, authorization)) throw new Refusal('Collector credential refused.', 401)
    const latest = await latestRead(env, row.id)
    if (latest && report.observedAt <= latest) throw new Refusal(olderRead, 409)
    if (latest !== previous) throw new Refusal('Another source read was recorded. Retry this report if it is still current.', 409)
    throw error
   }
   await runForType(env, resourceType, now).catch(() => console.error('Collector test evaluation failed after admission. Scheduled tests can retry.'))
   return json({ run, outcome }, report.complete ? 201 : 202)
  } catch (e) { return json({ error: e instanceof Refusal ? e.message : 'Collector storage unavailable; no completed read is claimed.' }, e instanceof Refusal ? e.status : 503) }
 }
}
