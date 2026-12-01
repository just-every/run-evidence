import type { Bindings } from '../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../door'
import { publicBase } from '../net'
import { scopedFetch } from '../ops/execution'
import { catalogueStatements } from '../tests/storage'
import { boundedBody, Refusal } from '../upload'
import { seal, unseal } from './custody'
import { startRun } from './runs'
import type { Connection } from './storage'

const revision = 'uptime/v1'
const endpoint = '/api/v1/monitors'
const maxPages = 10
const pageSize = 50

export interface UptimeMonitor {
 id: string
 name: string
 kind: string
 enabled: boolean
}

export const uptimeMonitorLink = (base: string, id: string) => base + endpoint + '/' + encodeURIComponent(id)
export const isAvailabilityMonitor = (monitor: UptimeMonitor) => ['http', 'keyword', 'api', 'tcp', 'udp', 'ping', 'dns', 'flow', 'mail', 'heartbeat'].includes(monitor.kind)

// Prefer the last finished attempt, even if it failed. Older successful runs
// remain in history and cannot supply current coverage after a failed attempt.
export async function uptimeSources(env: Bindings, now: Date) {
 const rows = (await env.DB.prepare(`SELECT c.id,c.label,c.status,c.last_success_at,c.last_error,r.id AS run_id,
  r.started_at,r.outcome,r.coverage_json FROM connections c LEFT JOIN collection_runs r ON r.id=(
   SELECT x.id FROM collection_runs x WHERE x.connection_id=c.id AND x.finished_at IS NOT NULL
   ORDER BY x.started_at DESC,x.rowid DESC LIMIT 1)
  WHERE c.provider='uptime' ORDER BY c.label,c.id`).all<{
   id: string; label: string; status: Connection['status']; last_success_at: string | null; last_error: string;
   run_id: string | null; started_at: string | null; outcome: string | null; coverage_json: string | null;
  }>()).results
 return rows.map(row => {
  const gap = row.status !== 'active' ? 'Uptime connection is ' + row.status + '.' :
   row.last_error || (row.outcome !== 'complete' || !row.started_at || row.started_at !== row.last_success_at
    ? 'A fresh authorized Uptime read is required.'
    : now.getTime() - Date.parse(row.started_at) > 36 * 3600000 ? 'The last Uptime read is stale.' : null)
  const monitors: UptimeMonitor[] = gap || !row.coverage_json ? [] : JSON.parse(row.coverage_json).monitors ?? []
  return { id: row.id, label: row.label, run_id: row.run_id, observed_at: row.started_at, gap, monitors }
 })
}

class UptimeReadError extends Error {
 constructor(message: string, readonly status = 0, readonly retryAfter = '') { super(message) }
}

function record(value: unknown): value is Record<string, unknown> {
 return !!value && typeof value === 'object' && !Array.isArray(value)
}

async function monitorsPage(base: string, secret: string, limit: number, cursor: string | null, signal: AbortSignal) {
 const url = new URL(base + endpoint)
 url.searchParams.set('limit', String(limit))
 if (cursor) url.searchParams.set('cursor', cursor)
 let response: Response
 try {
  response = await scopedFetch(url, { method: 'GET', headers: { authorization: 'Bearer ' + secret, accept: 'application/json' }, redirect: 'manual', signal })
 } catch { throw new UptimeReadError('Uptime could not be reached.') }
 if (response.status !== 200) {
  await response.body?.cancel().catch(() => {})
  throw new UptimeReadError(`Uptime monitor read returned HTTP ${response.status}.`, response.status, response.headers.get('retry-after') ?? '')
 }
 let body: unknown
 try { body = JSON.parse(new TextDecoder().decode(await boundedBody(response, 512 * 1024))) }
 catch { throw new UptimeReadError('Uptime returned an unreadable monitor page.') }
 if (!record(body) || !Array.isArray(body.items) || body.items.length > limit ||
     !(body.nextCursor === null || typeof body.nextCursor === 'string' && body.nextCursor.length > 0 && body.nextCursor.length <= 1000)) {
  throw new UptimeReadError('Uptime returned an invalid monitor list or cursor.')
 }
 const items = body.items.map((item: unknown): UptimeMonitor => {
  if (!record(item) || typeof item.id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(item.id) ||
      typeof item.name !== 'string' || !item.name.trim() || item.name.length > 200 ||
      typeof item.kind !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(item.kind) ||
      typeof item.enabled !== 'boolean') throw new UptimeReadError('Uptime returned an invalid monitor summary.')
  return { id: item.id, name: item.name, kind: item.kind, enabled: item.enabled }
 })
 return { items, next: body.nextCursor }
}

async function verify(base: string, secret: string) {
 try { await monitorsPage(base, secret, 1, null, AbortSignal.timeout(10000)) }
 catch (error) {
  if (!(error instanceof UptimeReadError)) throw error
  throw new Refusal(error.message + ' Check the instance address and its monitoring:read key.', error.status === 429 ? 429 : 400)
 }
}

export async function connectUptime(env: Bindings, actor: Actor, input: Input, now: Date) {
 const base = publicBase(text(input, 'api_base', 500), '', 'The Uptime address')
 if (base !== new URL(base).origin) throw new Refusal('Enter the Uptime origin without a path.')
 const label = text(input, 'label', 120, true) || 'Uptime ' + new URL(base).hostname
 const secret = text(input, 'secret', 2000)
 await verify(base, secret)
 const id = crypto.randomUUID(), sealed = await seal(env, secret, id)
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO connections(id,provider,label,account,api_base,secret_ciphertext,secret_iv,granted_scopes,status,created_by,created_name,created_at)
    VALUES(?,'uptime',?,?,?,?,?,'["monitoring:read"]','active',?,?,?)`).bind(id, label, new URL(base).host, base, sealed.ciphertext, sealed.iv, actor.id, actor.name, now.toISOString()),
  auditStatement(env, actor, 'connection.authorized', 'connection:' + id, now, 'succeeded', 'Uptime monitoring:read'),
  ...await catalogueStatements(env, 'uptime', actor, now),
 ])
 return { id }
}

export async function rotateUptime(env: Bindings, actor: Actor, connection: Connection, input: Input, now: Date) {
 const secret = text(input, 'secret', 2000)
 await verify(connection.api_base, secret)
 const sealed = await seal(env, secret, connection.id)
 await env.DB.batch([
  env.DB.prepare(`UPDATE connections SET secret_ciphertext=?,secret_iv=?,status='active',rotated_at=?,revoked_at=NULL,
    last_success_at=NULL,last_attempt_at=NULL,last_error='',backoff_seconds=0,next_attempt_at=NULL WHERE id=?`).bind(sealed.ciphertext, sealed.iv, now.toISOString(), connection.id),
  auditStatement(env, actor, 'connection.rotated', 'connection:' + connection.id, now),
 ])
}

async function readMonitors(base: string, secret: string) {
 const signal = AbortSignal.timeout(20000), monitors = new Map<string, UptimeMonitor>(), cursors = new Set<string>()
 let cursor: string | null = null
 for (let page = 0; page < maxPages; page++) {
  const { items, next }: { items: UptimeMonitor[]; next: string | null } = await monitorsPage(base, secret, pageSize, cursor, signal)
  for (const item of items) {
   if (monitors.has(item.id)) throw new UptimeReadError('Uptime repeated a monitor ID during pagination.')
   monitors.set(item.id, item)
  }
  if (next === null) return [...monitors.values()]
  if (cursors.has(next)) throw new UptimeReadError('Uptime repeated a pagination cursor.')
  cursors.add(next)
  cursor = next
 }
 throw new UptimeReadError('Uptime exceeded 500 monitors per collection. Use a key scoped to the monitors or tags you need.')
}

export async function runUptimeCollection(env: Bindings, connection: Connection, trigger: 'schedule' | 'manual', now: Date) {
 if (connection.next_attempt_at && connection.next_attempt_at > now.toISOString()) return { run: null, outcome: 'throttled' }
 const started = await startRun(env, connection, revision, trigger, now)
 if (!started) return { run: null, outcome: 'already running' }
 const { finish } = started, at = now.toISOString()
 if (connection.status !== 'active' || !connection.secret_ciphertext || !connection.secret_iv) return finish('failed', {}, 'connection is ' + connection.status)
 const failed = (message: string, status = 0, retryAfter = '') => {
  const wait = Math.min(3600, Math.max(60, connection.backoff_seconds * 2))
  const retry = /^\d+$/.test(retryAfter) ? now.getTime() + Number(retryAfter) * 1000 : Date.parse(retryAfter)
  const next = status === 429 ? new Date(now.getTime() + Math.min(86400000, Math.max(wait * 1000, Number.isFinite(retry) ? retry - now.getTime() : 0))).toISOString() : null
  const state = status === 401 || status === 403 ? 'needs reconnect' : 'active'
  return finish(next ? 'throttled' : 'failed', { gaps: [message] }, message, env.DB.prepare(`UPDATE connections
   SET status=?,last_attempt_at=?,last_error=?,next_attempt_at=?,backoff_seconds=? WHERE id=? AND status='active' AND secret_iv=?`)
   .bind(state, at, message, next, next ? wait : 0, connection.id, connection.secret_iv))
 }
 const secret = await unseal(env, connection.secret_ciphertext, connection.secret_iv, connection.id).catch(() => null)
 if (!secret) return failed('Stored Uptime credential cannot be decrypted. Reconnect with a new key.', 401)
 let monitors: UptimeMonitor[]
 try { monitors = await readMonitors(connection.api_base, secret) }
 catch (error) {
  if (!(error instanceof UptimeReadError)) throw error
  return failed(error.message, error.status, error.retryAfter)
 }
 if (new TextEncoder().encode(JSON.stringify(monitors)).length > 60000) return failed('The Uptime monitor inventory is too large. Use a more narrowly scoped key.')
 return finish('complete', { monitors, monitors_read: monitors.length }, '', env.DB.prepare(`UPDATE connections SET
  last_attempt_at=?,last_success_at=?,last_error='',next_attempt_at=NULL,backoff_seconds=0 WHERE id=? AND status='active' AND secret_iv=?`)
  .bind(at, at, connection.id, connection.secret_iv))
}
