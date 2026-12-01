import type { Bindings } from '../../auth.server'
import { runtimeBindings } from '../../auth.server'
import { json, uuid } from '../door'
import { boundedBody, Refusal } from '../upload'
import { prepareResourceUpsert, declareType } from '../resources'
import { runForType } from '../tests/engine'
import { startRun } from '../connect/runs'
import { authenticateCollector } from './storage'
import { profiles, validateReport, windowsProvider } from './profile'
// Receiving door for the reviewed collector only. Ordinary API tokens and
// owner cookies never acquire source-observation authority here.
export function collectorHandler(clock: () => Date) {
 return async (request: Request, original: Bindings): Promise<Response | null> => {
  const url = new URL(request.url), match = new RegExp(`^/collectors/(${uuid})/observations$`).exec(url.pathname)
  if (!match) return null
  const env = runtimeBindings(original), now = clock()
  if (url.origin !== env.AUTH_ORIGIN || request.headers.has('host') && request.headers.get('host')?.toLowerCase() !== url.host.toLowerCase() || request.headers.get('sec-fetch-site') === 'cross-site' || request.headers.has('origin') && request.headers.get('origin') !== env.AUTH_ORIGIN) return json({ error: 'Invalid collector origin.' }, 403)
  if (request.method !== 'POST') return json({ error: 'POST required.' }, 405)
  const row = await authenticateCollector(env, match[1], request.headers.get('authorization'))
  if (!row) return json({ error: 'Collector credential refused.' }, 401)
  try {
   if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Refusal('Send a JSON collector report.')
   let input: unknown
   try { input = JSON.parse(new TextDecoder().decode(await boundedBody(request, 8192))) } catch (e) { if (e instanceof Refusal) throw e; throw new Refusal('Invalid collector report JSON.') }
   const { resourceType, revision, schema, unsupported, error, problem } = profiles[row.provider]
   const windows = row.provider === windowsProvider
   if (JSON.parse(row.config_json).revision !== revision) throw new Refusal('Review and register the current collector profile before sending observations.', 409)
   const report = validateReport(row.provider, input, row.account, now)
   const live = await authenticateCollector(env, row.id, request.headers.get('authorization'))
   if (!live) return json({ error: 'Collector credential refused.' }, 401)
   const sourceTime = new Date(report.observedAt)
   const started = await startRun(env, live, revision, 'manual', sourceTime, { claimed_at: now.toISOString() }, now)
   if (!started) return json({ error: 'A collection is already running, or this source read is already recorded or older than its history.' }, 409)
   const ref = row.provider + ':' + row.id
   const source = { kind: 'source-observed' as const, ref, label: row.label }
   const coverage = { resources_expected: 1, received_at: now.toISOString(), unsupported }
   if (!report.complete) {
    // Preserve the resource in the denominator, immediately invalidate its read
    // time, and never stamp the failure as a successful source observation.
    const clear = env.DB.prepare('UPDATE resources SET observed_at=NULL WHERE type=? AND source_ref=? AND removed_at IS NULL').bind(resourceType, ref)
    // Devices enrolled before the inventory entry was created at enrollment
    // still enter the population if their first report is unreadable.
    const missingDevice = windows && !await env.DB.prepare('SELECT 1 FROM resources WHERE type=? AND source_ref=? AND removed_at IS NULL').bind(resourceType, ref).first()
    const enrollment = missingDevice ? await prepareResourceUpsert(env, resourceType, schema,
     [{ uniqueId: row.id, displayName: row.label, attributes: {} }], source, false, now) : null
    const result = await started.finish('failed', { ...coverage, resources_read: 0 }, error,
     env.DB.prepare('UPDATE connections SET last_attempt_at=?,last_error=? WHERE id=?').bind(now.toISOString(), problem, row.id),
     [...(enrollment?.statements ?? []), clear])
    await runForType(env, resourceType, now)
    return json(result, 202)
   }
   await declareType(env, resourceType, schema, 'reviewed collector ' + revision, now)
   // Identity includes the connection, so two collectors cannot overwrite one another.
   const written = await prepareResourceUpsert(env, resourceType, schema, [{ uniqueId: row.id, displayName: row.label, attributes: report.attributes }], source, 'source', now)
   if (written.results.some(r => r.outcome === 'rejected')) throw new Refusal('Collector resource admission refused.', 409)
   const stamp = env.DB.prepare('UPDATE resources SET observed_at=? WHERE id=?').bind(report.observedAt, written.results[0].id!)
   const result = await started.finish('complete', { ...coverage, resources_read: 1, source_read_at: report.observedAt, ...(windows ? report.attributes : {}) }, '',
    env.DB.prepare("UPDATE connections SET last_attempt_at=?,last_success_at=?,last_error='' WHERE id=?").bind(now.toISOString(), report.observedAt, row.id),
    [...written.statements, stamp])
   await runForType(env, resourceType, now)
   return json(result, 201)
  } catch (e) { return json({ error: e instanceof Refusal ? e.message : 'Collector storage unavailable; no completed read is claimed.' }, e instanceof Refusal ? e.status : 503) }
 }
}
