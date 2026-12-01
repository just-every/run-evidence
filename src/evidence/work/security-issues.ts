import type { Bindings } from '../../auth.server'
import { seal, unseal } from '../connect/custody'
import { auditStatement, text, type Actor, type Input } from '../door'
import { publicBase } from '../net'
import { DAY, slaForCreatedItems } from '../remedy/storage'
import { Refusal } from '../upload'
import { TrackerFailure } from './client'
import { vectorIssueChoices, vectorSecurityIssues, type VectorSecurityIssue } from './vector'

type Source = {
 id: string; api_base: string; workspace_id: string; workspace_name: string
 secret_ciphertext: string | null; secret_iv: string | null; revision: string
 project_id: string | null; project_name: string | null; label_id: string | null; label_name: string | null
 read_id: string | null; read_at: string | null
}
type History =
 | { kind: 'resolved in tracker' | 'reopen observed'; at: string }
 | { kind: 'priority changed'; at: string; from: string; to: string; previous_due_at: string; due_at: string }
type IssueRow = VectorSecurityIssue & { sla_policy_id: string | null; sla_days: number; due_at: string; history_json: string }
const excluded = (category: string) => category === 'canceled' || category === 'duplicate'
const closed = (category: string) => category === 'completed' || excluded(category)

export const safeSource = ({ secret_ciphertext, secret_iv, revision: _revision, ...source }: Source) =>
 ({ ...source, connected: !!(secret_ciphertext && secret_iv) })
export const issueSources = async (env: Bindings) =>
 (await env.DB.prepare('SELECT * FROM vector_issue_sources ORDER BY workspace_name,id').all<Source>()).results.map(safeSource)
export async function requireIssueSource(env: Bindings, id: string) {
 const source = await env.DB.prepare('SELECT * FROM vector_issue_sources WHERE id=?').bind(id).first<Source>()
 if (!source) throw new Refusal('Vector source not found.', 404)
 return source
}
async function readVector<T>(read: () => Promise<T>) {
 try { return await read() }
 catch (error) {
  if (!(error instanceof TrackerFailure)) throw error
  if (error.kind === 'unauthorized') throw new Refusal('Vector refused read access. Reconnect with a token that has issues:read and metadata:read.', 409)
  if (error.kind === 'throttled') throw new Refusal('Vector rate limited the read. Try again later.', 429)
  if (error.status === 422 && error.body === null) throw new Refusal(error.message, 422)
  throw new Refusal('The Vector read was incomplete. Check the connection and try again.', 502)
 }
}
export async function connectIssueSource(env: Bindings, actor: Actor, input: Input, now: Date) {
 const base = publicBase(text(input, 'api_base'), '', 'The Vector address')
 const token = text(input, 'token', 2000)
 const { workspace } = await readVector(() => vectorIssueChoices(base, token))
 const existing = await env.DB.prepare('SELECT id FROM vector_issue_sources WHERE api_base=? AND workspace_id=?').bind(base, workspace.id).first<{ id: string }>()
 const id = existing?.id ?? crypto.randomUUID(), revision = crypto.randomUUID()
 const secret = await seal(env, token, id)
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO vector_issue_sources(id,api_base,workspace_id,workspace_name,secret_ciphertext,secret_iv,revision)
   VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET workspace_name=excluded.workspace_name,secret_ciphertext=excluded.secret_ciphertext,secret_iv=excluded.secret_iv,revision=excluded.revision`)
   .bind(id, base, workspace.id, workspace.name, secret.ciphertext, secret.iv, revision),
  auditStatement(env, actor, 'vector-issues.connected', 'vector-issues:' + id, now),
 ])
 return { id }
}
export async function disconnectIssueSource(env: Bindings, actor: Actor, source: Source, now: Date) {
 await env.DB.batch([
  env.DB.prepare('UPDATE vector_issue_sources SET secret_ciphertext=NULL,secret_iv=NULL,revision=? WHERE id=?').bind(crypto.randomUUID(), source.id),
  auditStatement(env, actor, 'vector-issues.disconnected', 'vector-issues:' + source.id, now),
 ])
}
async function sourceChoices(source: Source, token: string) {
 const choices = await readVector(() => vectorIssueChoices(publicBase(source.api_base, ''), token))
 if (choices.workspace.id !== source.workspace_id) throw new Refusal('This token points to a different Vector workspace.', 409)
 return choices
}
async function readToken(env: Bindings, source: Source) {
 if (!source.secret_ciphertext || !source.secret_iv) throw new Refusal('Reconnect this Vector source before reading issues.', 409)
 try { return await unseal(env, source.secret_ciphertext, source.secret_iv, source.id) }
 catch { throw new Refusal('The stored Vector credential is unavailable. Reconnect to refresh the saved results.', 409) }
}
export async function issueChoices(env: Bindings, source: Source) {
 if (!source.secret_ciphertext || !source.secret_iv) return null
 return sourceChoices(source, await readToken(env, source))
}
export async function syncSecurityIssues(env: Bindings, actor: Actor, source: Source, input: Input, now: Date) {
 const token = await readToken(env, source)
 const choices = await sourceChoices(source, token)
 const project = choices.projects.find(p => p.id === input.project_id), selectedLabel = choices.labels.find(l => l.id === input.label_id)
 if (!project || !selectedLabel) throw new Refusal('Choose a project and label visible to this Vector token.')
 const remote = await readVector(() => vectorSecurityIssues(publicBase(source.api_base, ''), token, project.id, selectedLabel.id))
 const readAt = now.toISOString(), readId = crypto.randomUUID()
 const { results } = await env.DB.prepare('SELECT * FROM vector_security_issues WHERE source_id=? AND id IN (SELECT value FROM json_each(?))')
  .bind(source.id, JSON.stringify(remote.map(i => i.id))).all<IssueRow>()
 const prior = new Map(results.map(row => [row.id, row]))
 const policies = await slaForCreatedItems(env, 'security issue', remote.filter(i => !prior.has(i.id) || prior.get(i.id)!.severity !== i.severity).map(i => ({
  ...i, created_at: prior.get(i.id)?.created_at ?? i.created_at,
 })))
 const rows = remote.map(i => {
  const previous = prior.get(i.id)
  const created = previous?.created_at ?? i.created_at
  const policy = policies.get(i.id)
  const days = policy?.days ?? previous!.sla_days
  const due = policy ? new Date(Date.parse(created) + days * DAY).toISOString() : previous!.due_at
  if (previous && i.created_at !== created) throw new Refusal('A Vector issue returned a different creation time. The saved results are unchanged.', 502)
  const history: History[] = previous ? JSON.parse(previous.history_json) : []
  if (i.resolved_at && previous?.resolved_at !== i.resolved_at) history.push({ kind: 'resolved in tracker', at: i.resolved_at })
  if (previous && closed(previous.category) && !closed(i.category)) history.push({ kind: 'reopen observed', at: readAt })
  if (previous && previous.severity !== i.severity) history.push({
   kind: 'priority changed', at: readAt, from: previous.severity, to: i.severity, previous_due_at: previous.due_at, due_at: due,
  })
  return { ...i, created_at: created, sla_policy_id: policy ? policy.id : previous!.sla_policy_id, sla_days: days,
   due_at: due, history_json: JSON.stringify(history) }
 })
 // A competing read, reconnect or disconnect invalidates the entire write.
 // Only the winning source revision can publish rows or its audit event.
 const current = 'EXISTS(SELECT 1 FROM vector_issue_sources WHERE id=? AND revision=?)'
 const statements = [env.DB.prepare(`UPDATE vector_issue_sources SET revision=?,project_id=?,project_name=?,label_id=?,label_name=?,read_id=?,read_at=?
  WHERE id=? AND revision=?`).bind(readId, project.id, project.name, selectedLabel.id, selectedLabel.name, readId, readAt, source.id, source.revision)]
 const fields = ['id','identifier','title','created_at','severity','status','category','resolved_at','sla_policy_id','sla_days','due_at','history_json']
 for (let offset = 0; offset < rows.length; offset += 50) {
  statements.push(env.DB.prepare(`INSERT INTO vector_security_issues(source_id,read_id,${fields.join(',')})
   SELECT ?,?,${fields.map(field => `json_extract(value,'$.${field}')`).join(',')} FROM json_each(?) WHERE ${current}
   ON CONFLICT(source_id,id) DO UPDATE SET read_id=excluded.read_id,${fields.slice(1).map(field => `${field}=excluded.${field}`).join(',')}`)
   .bind(source.id, readId, JSON.stringify(rows.slice(offset, offset + 50)), source.id, readId))
 }
 statements.push(env.DB.prepare(`INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,revision)
  SELECT ?,'owner',?,?,'vector-issues.read',?,'succeeded',?,?,? WHERE ${current}`)
  .bind(crypto.randomUUID(), actor.id, actor.name, 'vector-issues:' + source.id, `${rows.length} matching issues`, readAt, readId, source.id, readId))
 const [saved] = await env.DB.batch(statements)
 if (!saved.meta.changes) throw new Refusal('The Vector connection or selection changed during this read. Read again.', 409)
 return { matched: rows.length }
}
export async function securityIssueReport(env: Bindings, id: string, now: Date) {
 const [sources, list] = await env.DB.batch([
  env.DB.prepare('SELECT * FROM vector_issue_sources WHERE id=?').bind(id),
  env.DB.prepare(`SELECT i.* FROM vector_security_issues i JOIN vector_issue_sources s ON s.id=i.source_id AND s.read_id=i.read_id
   WHERE s.id=? ORDER BY i.due_at,i.identifier`).bind(id),
 ])
 const source = sources.results[0] as Source | undefined
 if (!source) throw new Refusal('Vector source not found.', 404)
 const base = publicBase(source.api_base, '')
 const issues = (list.results as IssueRow[]).map(({ history_json, ...row }) => ({
  ...row, source_url: `${base}/app/issues/${encodeURIComponent(row.identifier)}`, provenance: 'source-observed', observed_at: source.read_at,
  history: JSON.parse(history_json) as History[],
  sla_status: row.resolved_at ? (row.resolved_at <= row.due_at ? 'Resolved within SLA' : 'SLA missed')
   : excluded(row.category) ? 'Closed without resolution' : now.getTime() >= Date.parse(row.due_at) ? 'Open and overdue' : 'Open within SLA',
 }))
 return { source, issues }
}
