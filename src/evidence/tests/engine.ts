import { linuxProfile } from '../collector/profile'
import {collectionReceiptTime} from '../connect/clock'
import {sourceAuthorities,sourceAuthorityGap} from '../connect/source-authority'
import { runDefinitions } from '../control-definition/storage'
import type { Bindings } from '../../auth.server'
import type { Resource } from '../resources'
import { remediationStatements } from '../remedy/storage'
import type { PrivateGitRead } from '../remedy/git-fix'
import { resourceType as privateGitRepository } from '../collector/profile'
import { acceptedLibraryRevision } from '../program/library-revision'
import { evaluate, parseCriteria } from './criteria'
import { activeExceptions, CADENCE_MS, exclusions, latestRevision, requireTest, sourceFreshnessMs, type Observation, type TestRow } from './storage'
import { isAvailabilityMonitor, uptimeSources } from '../connect/uptime'
import { monitorMappings, productionServices, type Mapping } from '../inventory/production'
import { availabilityTestId } from '../connect/uptime-catalogue'
type Trigger = 'schedule' | 'source-change' | 'manual' | 'retest'

export async function availabilityCoverage(env: Bindings, now: Date, options: { inScopeOnly?: boolean; maxAge?: number } = {}) {
 const services = (await productionServices(env)).filter(service =>
  !options.inScopeOnly || (service.scope !== 'excluded' && service.lifecycle !== 'retired'))
 if (!services.length) return []
 const [sources, mappings] = await Promise.all([uptimeSources(env, now, options.maxAge), monitorMappings(env, 'current')])
 const byConnection = new Map(sources.map(source => [source.id, source]))
 const mappingsByService = new Map<string, Mapping[]>()
 for (const mapping of mappings) {
  const own = mappingsByService.get(mapping.service_id) ?? []
  own.push(mapping)
  mappingsByService.set(mapping.service_id, own)
 }
 return services.map(service => {
  const base = { id: service.id, name: service.display_name }
  const observations = (mappingsByService.get(service.id) ?? []).map(mapping => {
   const source = byConnection.get(mapping.connection_id)
   const monitor = source?.monitors.find(m => m.id === mapping.monitor_id)
   const gap = source?.gap ?? (monitor ? null : 'Uptime did not return this mapped monitor.')
   return {
    mapping_id: mapping.id, connection_id: mapping.connection_id, monitor_id: mapping.monitor_id, collection_run: source?.run_id ?? null,
    source_read_at: source?.observed_at ?? null,
    enabled: monitor && isAvailabilityMonitor(monitor) ? monitor.enabled : monitor ? false : null, gap,
   }
  })
  const enabled = observations.some(o => o.enabled === true), gaps = [...new Set(observations.flatMap(o => o.gap ? [o.gap] : []))]
  const configured = enabled ? true : gaps.length ? null : false
  const reason = enabled ? 'An enabled availability monitor is mapped to this service.' :
   gaps.length ? gaps.join(' ') : observations.length ? 'No mapped availability monitor is enabled.' : 'No availability monitor is mapped.'
  const result = configured === null ? 'unknown' as const : configured ? 'pass' as const : 'fail' as const
  return { ...base, result, reason, actual: { availability_monitor_enabled: configured, monitor_observations: observations } }
 })
}
// One run evaluates the declared population under the latest revision and
// appends immutable observations, stamped with the library revision in force
// (LIBRARY-001). Remediation follows in the same transaction.
export async function runTest(env: Bindings, testId: string, trigger: Trigger, now: Date, only?: string | string[], gitRead?: PrivateGitRead) {
 const row = await requireTest(env, testId), revision = (await latestRevision(env, testId))!
 const criteria = parseCriteria(revision.criteria_json), excluded = exclusions(revision.excluded_json)
 const selected = typeof only === 'string' ? [only] : only
 const population = (await env.DB.prepare('SELECT * FROM resources WHERE type=? AND removed_at IS NULL' + (selected ? ' AND id IN (SELECT value FROM json_each(?))' : '') + ' ORDER BY unique_id').bind(...(selected ? [row.resource_type, JSON.stringify(selected)] : [row.resource_type])).all<Resource>()).results
 const authorities=population.some(r=>r.source_kind==='source-observed')?await sourceAuthorities(env):[]
 const coverage = row.catalogue_id === availabilityTestId
  ? new Map((await availabilityCoverage(env, now, { maxAge: sourceFreshnessMs(row.cadence) })).map(result => [result.id, result]))
  : null
 const exceptions = (await activeExceptions(env, now)).filter(e => e.test_id === testId)
 const run = crypto.randomUUID(), at = now.toISOString(), observations: Observation[] = []
 const previous = (await env.DB.prepare('SELECT MAX(started_at) AS at FROM test_runs WHERE test_id=?').bind(testId).first<{ at: string | null }>())?.at ?? null
 let matchedGitRead: PrivateGitRead | undefined
 for (const resource of population) {
  const exclusion = excluded.find(e => e.resource_id === resource.id)
  // A collector read older than the cadence allows is stale: unknown, never carried forward.
  const stale = resource.source_kind === 'source-observed' && (!resource.observed_at || now.getTime() - Date.parse(resource.observed_at) > sourceFreshnessMs(row.cadence))
  const authority=resource.source_kind==='source-observed'?sourceAuthorityGap(resource.source_ref,authorities):null
  const attributes = JSON.parse(resource.attributes_json)
  const monitoring = coverage?.get(resource.id)
  const evaluated = exclusion ? { result: 'not applicable' as const, actual: {}, reason: 'Out of scope: ' + exclusion.rationale } : stale ? { result: 'unknown' as const, actual: {}, reason: `No successful source read since ${resource.observed_at ?? 'connection'}; the last read is stale` } : authority ? {result:'unknown' as const,actual:{},reason:authority} :
   monitoring?.result === 'unknown' ? monitoring : evaluate(criteria, monitoring?.actual ?? attributes)
  const reason = monitoring && monitoring.result === evaluated.result && !exclusion ? monitoring.reason : evaluated.reason
  const privateBranchCount = resource.type === privateGitRepository && resource.source_kind === 'source-observed' && resource.source_ref.startsWith('private-git:') &&
   criteria.length === 1 && criteria[0].attribute === 'branches' && criteria[0].op === 'min'
  if (privateBranchCount && (evaluated.result === 'pass' || evaluated.result === 'fail')) {
   Object.assign(evaluated.actual, { git_head: attributes.head, git_read_at: resource.observed_at })
   if (gitRead?.resource === resource.id && gitRead.at === resource.observed_at &&
    Object.entries(gitRead.attributes).every(([key, value]) => attributes[key] === value)) matchedGitRead = gitRead
  }
  const exception = exceptions.find(e => e.resource_id === resource.id || e.resource_id === null)
  observations.push({ id: crypto.randomUUID(), run_id: run, test_id: testId, revision: revision.revision, resource_id: resource.id, result: evaluated.result, expected_json: revision.criteria_json, actual_json: JSON.stringify(monitoring && !exclusion ? { ...monitoring.actual, ...evaluated.actual } : evaluated.actual), reason, source_kind: resource.source_kind, source_ref: resource.source_ref, observed_at: at, exception_id: exception?.id ?? null, interval_from: previous })
 }
 const count = (result: string) => observations.filter(o => o.result === result).length
 await env.DB.batch([
  env.DB.prepare("INSERT INTO test_runs(id,test_id,revision,trigger,started_at,finished_at,outcome,population,passed,failed,unknown,not_applicable) VALUES(?,?,?,?,?,?,'complete',?,?,?,?,?)").bind(run, testId, revision.revision, trigger, at, at, observations.length, count('pass'), count('fail'), count('unknown'), count('not applicable')),
  env.DB.prepare('INSERT INTO run_library_revisions(run_id,library_revision) VALUES(?,?)').bind(run, await acceptedLibraryRevision(env)),
  ...(observations.length ? [env.DB.prepare("INSERT INTO observations(id,run_id,test_id,revision,resource_id,result,expected_json,actual_json,reason,source_kind,source_ref,observed_at,exception_id,interval_from) SELECT value->>'id',value->>'run_id',value->>'test_id',value->>'revision',value->>'resource_id',value->>'result',value->>'expected_json',value->>'actual_json',value->>'reason',value->>'source_kind',value->>'source_ref',value->>'observed_at',value->>'exception_id',value->>'interval_from' FROM json_each(?)").bind(JSON.stringify(observations))] : []),
  ...await runDefinitions(env, testId, run, now),
  ...await remediationStatements(env, row, observations, now, matchedGitRead),
 ])
 return { run, observations }
}
// Scheduled runs: configuration tests at least hourly, period tests daily.
export async function runDueTests(env: Bindings, now: Date, limit = 25) {
 const { results } = await env.DB.prepare('SELECT t.*,(SELECT MAX(started_at) FROM test_runs r WHERE r.test_id=t.id) AS last_run FROM tests t WHERE t.enabled=1 ORDER BY last_run IS NOT NULL,last_run').all<TestRow & { last_run: string | null }>()
 const due = results.filter(t => !t.last_run || now.getTime() - Date.parse(t.last_run) >= CADENCE_MS[t.cadence] - 5 * 60000).slice(0, limit)
 for (const t of due) await runTest(env, t.id, 'schedule', now)
 return due.length
}
// A source change re-runs the tests that read that resource type.
export async function runForType(env: Bindings, type: string, now: Date, gitRead?: PrivateGitRead) {
 now=collectionReceiptTime(now)
 const { results } = await env.DB.prepare('SELECT id FROM tests WHERE enabled=1 AND resource_type=?').bind(type).all<{ id: string }>()
 for (const t of results) await runTest(env, t.id, 'source-change', now, undefined, gitRead)
 return results.length
}

// Withdrawal and credential rejection append unknown evaluations without
// rewriting original receipts, resources, test runs or source snapshots.
export async function runForConnection(env:Bindings,id:string,now:Date){
 const types=(await env.DB.prepare("SELECT DISTINCT type FROM resources WHERE source_kind='source-observed' AND removed_at IS NULL AND (source_ref=? OR substr(source_ref,-length(?)-1)=':'||?)").bind(id,id,id).all<{type:string}>()).results
 for(const row of types)await runForType(env,row.type,now)
}
