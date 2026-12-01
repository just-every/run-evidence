import type { Bindings } from '../../auth.server'
import { runtimeBindings } from '../../auth.server'
import { json, uuid } from '../door'
import { boundedBody, Refusal } from '../upload'
import { prepareResourceUpsert, type Source } from '../resources'
import { runForType } from '../tests/engine'
import { withCollectionClock } from '../connect/clock'
import { startRun } from '../connect/runs'
import { recordSemgrep } from '../vuln/semgrep'
import { semgrepRevision, validateSemgrepReport } from '../vuln/semgrep-profile'
import { authenticateCollector } from './storage'
import { collectorProfile, linuxProfile, sdkRevision, sdkType, sdkSchema, manifestPath, validateReport } from './profile'
// Receiving door for the reviewed collector only. Ordinary API tokens and
// owner cookies never acquire source-observation authority here.
export function collectorHandler(clock: () => Date) {
 return (request: Request, original: Bindings): Promise<Response | null> => withCollectionClock(clock, async () => {
  const url = new URL(request.url), match = new RegExp(`^/collectors/(${uuid})/observations$`).exec(url.pathname)
  if (!match) return null
  const env = runtimeBindings(original), now = clock()
  if (url.origin !== env.AUTH_ORIGIN || request.headers.has('host') && request.headers.get('host')?.toLowerCase() !== url.host.toLowerCase() || request.headers.get('sec-fetch-site') === 'cross-site' || request.headers.has('origin') && request.headers.get('origin') !== env.AUTH_ORIGIN) return json({ error: 'Invalid collector origin.' }, 403)
  if (request.method !== 'POST') return json({ error: 'POST required.' }, 405)
  const row = await authenticateCollector(env, match[1], request.headers.get('authorization'))
  if (!row) return json({ error: 'Collector credential refused.' }, 401)
  const profile = collectorProfile(row.provider)!
  const { resourceType, revision, schema, unsupported } = profile
  const sourceRef = profile.provider + ':' + row.id
  try {
   if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Refusal('Send a JSON collector report.')
   const reviewedRevision = JSON.parse(row.config_json).revision
   let input: unknown
   try { input = JSON.parse(new TextDecoder().decode(await boundedBody(request, reviewedRevision === semgrepRevision ? 96000 : 8192))) } catch (e) { if (e instanceof Refusal) throw e; throw new Refusal('Invalid collector report JSON.') }
   if (reviewedRevision === semgrepRevision) {
    const report = validateSemgrepReport(input, row.account, now)
    return json(await recordSemgrep(env, row, report, now), report.complete ? 201 : 202)
   }
   const scanning = reviewedRevision === sdkRevision
   if (reviewedRevision !== revision && !(scanning && profile !== linuxProfile)) throw new Refusal('Review and register the current collector profile before sending observations.', 409)
   const report = validateReport(input, row.account, now, profile, reviewedRevision)
   const live = await authenticateCollector(env, row.id, request.headers.get('authorization'))
   if (!live) return json({ error: 'Collector credential refused.' }, 401)
   const sourceTime = new Date(report.observedAt), started = await startRun(env, row, reviewedRevision, 'manual', sourceTime, {}, now)
   if (!started) return json({ error: 'A collection is running, or this read has already been recorded or superseded.' }, 409)
   const source: Source = { kind: 'source-observed', ref: sourceRef, label: row.label }
   if (!report.complete) {
    // Preserve the resource in the denominator, immediately invalidate its read
    // time, and never stamp the failure as a successful source observation.
    const unread = env.DB.prepare('UPDATE resources SET observed_at=NULL WHERE source_ref=?').bind(source.ref)
    const result = await started.finish('failed', { resources_expected: 1, resources_read: 0, received_at: now.toISOString(), unsupported }, profile.error, env.DB.prepare('UPDATE connections SET last_attempt_at=?,last_error=? WHERE id=?').bind(now.toISOString(), profile.problem, row.id), [unread])
    await runForType(env, resourceType, now)
    if (scanning) await runForType(env, sdkType, now)
    return json(result, 202)
   }
   // Identity includes the connection, so two collectors cannot overwrite one another.
   const repository = await prepareResourceUpsert(env, resourceType, schema, [{ uniqueId: row.id, displayName: row.label, attributes: report.attributes }], source, 'source', now)
   const sdks = report.packages && await prepareResourceUpsert(env, sdkType, sdkSchema, report.packages.map(name => ({ uniqueId: name, displayName: name, attributes: { manifest_path: manifestPath, commit: report.attributes.head } })), source, 'source', now)
   if ([...repository.results, ...(sdks?.results ?? [])].some(r => r.outcome === 'rejected')) throw new Refusal('Collector resource admission refused.', 409)
   const observed = (type: string, at: string | null) => env.DB.prepare('UPDATE resources SET observed_at=? WHERE type=? AND source_ref=? AND removed_at IS NULL').bind(at, type, source.ref)
   const sourceWrites = [...repository.statements, ...(sdks?.statements ?? []), observed(resourceType, report.observedAt)]
   if (scanning) sourceWrites.push(observed(sdkType, sdks ? report.observedAt : null))
   const gap = scanning && !sdks ? 'manifest_unreadable' : ''
   const coverage = { resources_expected: 1, resources_read: 1, source_read_at: report.observedAt, received_at: now.toISOString(), unsupported, ...(profile === linuxProfile ? report.attributes : {}), ...(report.verification ? { git_verification: report.verification } : {}), ...(scanning ? { ai_sdk_scan: { manifest_path: manifestPath, commit: report.attributes.head, count: report.packages?.length ?? null } } : {}) }
   const connectionUpdate = env.DB.prepare('UPDATE connections SET last_attempt_at=?,last_success_at=?,last_error=? WHERE id=?').bind(now.toISOString(), report.observedAt, gap ? 'AI SDK inventory is unknown. Check the committed root package.json and run the collector again.' : '', row.id)
   const result = await started.finish(gap ? 'partial' : 'complete', coverage, gap, connectionUpdate, sourceWrites)
   const resource = repository.results[0]?.id
   await runForType(env, resourceType, now, resource && result.outcome === 'complete'
    ? { resource, at: report.observedAt, receivedAt: now.toISOString(), collection: result.run, attributes: report.attributes, verification: report.verification } : undefined)
   if (scanning) await runForType(env, sdkType, now)
   return json(result, 201)
  } catch (e) { return json({ error: e instanceof Refusal ? e.message : 'Collector storage unavailable; no completed read is claimed.' }, e instanceof Refusal ? e.status : 503) }
 })
}
