import type { Bindings } from '../../auth.server'
import { digest } from '../api/tokens'
import type { Connection } from '../connect/storage'
import { DAY, slaFor } from '../remedy/storage'
import { declareType, resourceHistory, type Resource, type ResourceSchema } from '../resources'
import { Refusal } from '../upload'
import { findingKey, semgrepIncomplete, semgrepRevision, semgrepType, type ScanFinding, type ScanReport } from './semgrep-profile'

const schema: ResourceSchema = {
 fields: { rule: 'string', path: 'string', line: 'number', severity: 'string', matches: 'number', state: 'string', event: 'string', first_detected: 'string', last_seen: 'string', verified_at: 'string', due_date: 'string', sla_days: 'number', sla_policy_id: 'string', scope: 'string', run: 'string' },
 required: ['rule', 'path', 'severity', 'state', 'due_date'],
}
const sourceRef = (id: string) => 'private-semgrep:' + id
export const declareSemgrep = (env: Bindings, now: Date) => declareType(env, semgrepType, schema, semgrepRevision, now)

type Finding = ScanFinding & {
 state: 'open' | 'verified'; event: 'detected' | 'seen' | 'verified' | 'reopened'
 first_detected: string; last_seen: string; verified_at: string | null; due_date: string
 sla_days: number; sla_policy_id: string | null; scope: string; run: string
}
const findingAttributes = (r: Resource): Finding => JSON.parse(r.attributes_json)
const present = (r: Resource, now: Date) => {
 const f = findingAttributes(r)
 const sla_status = f.verified_at ? (f.verified_at <= f.due_date ? 'resolved within SLA' : 'resolved after SLA')
  : now.toISOString() > f.due_date ? 'past due' : 'within SLA'
 return { id: r.id, connection_id: r.source_ref.slice('private-semgrep:'.length), label: r.source_label, provenance: 'Semgrep CE', sla_status, ...f }
}
export async function semgrepFindings(env: Bindings, now: Date, id?: string) {
 const rows = await env.DB.prepare(`SELECT * FROM resources WHERE type=? AND source_kind='source-observed' AND removed_at IS NULL${id ? ' AND id=?' : ''} ORDER BY first_seen_at,id`)
  .bind(semgrepType, ...(id ? [id] : [])).all<Resource>()
 return rows.results.map(r => present(r, now))
}
export async function semgrepFinding(env: Bindings, id: string, now: Date) {
 const [finding] = await semgrepFindings(env, now, id)
 if (!finding) throw new Refusal('Semgrep finding not found.', 404)
 const events = (await resourceHistory(env, id)).map(row => ({ at: row.at, ...JSON.parse(row.attributes_json) as Finding }))
 return { finding, events }
}

export async function recordSemgrep(env: Bindings, connection: Connection, report: ScanReport, now: Date) {
 const at = report.observedAt, received = now.toISOString(), run = crypto.randomUUID(), ref = sourceRef(connection.id)
 const latest = await env.DB.prepare('SELECT MAX(started_at) AS at FROM collection_runs WHERE connection_id=?').bind(connection.id).first<string>('at')
 if (latest && at <= latest) throw new Refusal('This scan was already recorded or is older than its history.', 409)

 const changes: { id: string; key: string; rule: string; attributes: string; hash: string; change: string }[] = []
 if (report.complete) {
  const scope = await env.DB.prepare("SELECT json_extract(coverage_json,'$.scope') AS scope FROM collection_runs WHERE connection_id=? AND outcome='complete' ORDER BY started_at DESC LIMIT 1")
   .bind(connection.id).first<string>('scope')
  if (scope && scope !== report.scope) throw new Refusal('This checkout or rules file differs from the registered scan scope. Register a new Semgrep connection for the new scope.', 409)
  const previous = (await env.DB.prepare('SELECT * FROM resources WHERE type=? AND source_ref=?').bind(semgrepType, ref).all<Resource>()).results
  const known = new Map(previous.map(r => [r.unique_id, r]))
  const sightings = await Promise.all(report.findings.map(async f => ({ finding: f, key: await digest(findingKey(f)) })))
  const seen = new Set(sightings.map(f => f.key)), checked = new Set(report.checked)
  const policies = new Map([...new Set(report.findings.map(f => f.severity))].map(s => [s, slaFor(env, 'vulnerability', s, new Date(at))]))

  const retain = async (key: string, f: Finding, prior?: Resource) => {
   const attributes = JSON.stringify(f)
   changes.push({ id: prior?.id ?? crypto.randomUUID(), key, rule: f.rule, attributes, hash: await digest(attributes), change: prior ? 'updated' : 'created' })
  }
  await Promise.all([
   ...sightings.map(async ({ finding, key }) => {
    const prior = known.get(key), f = prior && findingAttributes(prior)
    const sla = (await policies.get(finding.severity))!
    return retain(key, {
     ...finding, state: 'open', event: !f ? 'detected' : f.state === 'verified' ? 'reopened' : 'seen',
     first_detected: f?.first_detected ?? at, last_seen: at, verified_at: null,
     due_date: f?.due_date ?? new Date(Date.parse(at) + sla.days * DAY).toISOString(),
     sla_days: f?.sla_days ?? sla.days, sla_policy_id: f ? f.sla_policy_id : sla.id,
     scope: report.scope, run,
    }, prior)
   }),
   ...previous.filter(r => !seen.has(r.unique_id)).map(async r => {
    const f = findingAttributes(r)
    if (f.state === 'open' && f.scope === report.scope && checked.has(r.unique_id)) {
     await retain(r.unique_id, { ...f, state: 'verified', event: 'verified', verified_at: at, run }, r)
    }
   }),
  ])
 }
 if (changes.length > 1000) throw new Refusal('This scan would update more than 1,000 findings. Reduce the scan scope before retrying.', 413)

 const outcome = report.complete ? 'complete' : 'failed'
 const coverage = report.complete
  ? { scope: report.scope, files_scanned: report.filesScanned, checked: report.checked, findings: report.findings.length, source_read_started_at: at, received_at: received }
  : { received_at: received }
 // The run, current rows and immutable history commit together. Compare the
 // exact prior run and receiving authority so a concurrent scan or rotation
 // cannot apply state calculated before it.
 const statements = [
  env.DB.prepare(`INSERT INTO collection_runs(id,connection_id,trigger,connector_revision,started_at,finished_at,outcome,coverage_json,error_code)
   SELECT ?,id,'manual',?,?,?,?,?,? FROM connections WHERE id=? AND status='active' AND collector_token_hash=?
    AND (SELECT MAX(started_at) FROM collection_runs WHERE connection_id=connections.id) IS ?`)
   .bind(run, semgrepRevision, at, received, outcome, JSON.stringify(coverage), report.complete ? '' : 'semgrep_incomplete', connection.id, connection.collector_token_hash ?? null, latest ?? null),
  env.DB.prepare(`UPDATE connections SET last_attempt_at=?,last_success_at=COALESCE(?,last_success_at),last_error=?
   WHERE id=? AND EXISTS(SELECT 1 FROM collection_runs WHERE id=?)`).bind(received, report.complete ? at : null, report.complete ? '' : semgrepIncomplete, connection.id, run),
  env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,revision)
   SELECT ?,'system','system','Evidence collector',?,?,?,'',?,? FROM collection_runs WHERE id=?`)
   .bind(crypto.randomUUID(), 'collection.' + outcome, 'connection:' + connection.id, report.complete ? 'succeeded' : 'failed', received, semgrepRevision, run),
 ]
 for (let start = 0; start < changes.length; start += 50) {
  const data = JSON.stringify(changes.slice(start, start + 50))
  statements.push(
   env.DB.prepare(`INSERT INTO resources(id,type,unique_id,display_name,source_kind,source_ref,source_label,attributes_json,attributes_hash,first_seen_at,updated_at,observed_at)
    SELECT value->>'id',?,value->>'key',value->>'rule','source-observed',?,?,value->>'attributes',value->>'hash',?,?,?
    FROM json_each(?) WHERE EXISTS(SELECT 1 FROM collection_runs WHERE id=?)
    ON CONFLICT(id) DO UPDATE SET attributes_json=excluded.attributes_json,attributes_hash=excluded.attributes_hash,updated_at=excluded.updated_at,observed_at=excluded.observed_at`)
    .bind(semgrepType, ref, connection.label, at, at, at, data, run),
   env.DB.prepare(`INSERT INTO resource_versions(id,resource_id,change,attributes_json,source_ref,at)
    SELECT lower(hex(randomblob(16))),value->>'id',value->>'change',value->>'attributes',?,?
    FROM json_each(?) WHERE EXISTS(SELECT 1 FROM collection_runs WHERE id=?)`).bind(ref, at, data, run),
  )
 }
 const [saved] = await env.DB.batch(statements)
 if (!saved.meta.changes) throw new Refusal('The scan connection or its history changed. Check the connection and rerun.', 409)
 return { run, outcome }
}
