import { capabilityAllowed } from '../archive/capabilities'
import type { Bindings } from '../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../door'
import { digest } from '../api/tokens'
import { Refusal } from '../upload'
import { requireConnection, type Connection } from '../connect/storage'
import { collectorProfile, defaultFileVaultStaleDays, gitProvider, macProvider } from './profile'
import { declareType, upsertResources } from '../resources'
import { runForType } from '../tests/engine'
const tokenValue = () => 'evc_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
export async function registerCollector(env: Bindings, actor: Actor, input: Input, now: Date) {
 if (input.reviewed !== 'yes') throw new Refusal('Review the installed fixed-function collector and its declared data before registration.')
 const profile = collectorProfile(input.profile ?? gitProvider)
 if (!profile) throw new Refusal('Choose a supported private collector profile.')
 const { provider, resourceType, schema, revision, subject, permissions } = profile
 const staleDays = provider === macProvider ? text(input, 'stale_days', 3, true) || String(defaultFileVaultStaleDays) : ''
 if (staleDays && (!/^\d+$/.test(staleDays) || Number(staleDays) < 1 || Number(staleDays) > 365)) throw new Refusal('Choose a stale window from 1 to 365 days.')
 const label = text(input, 'label', 120)
 if (!/^[\x21-\x7e][\x20-\x7e]{0,119}$/.test(label)) throw new Refusal(`Use a printable ${subject} label.`)
 const id = crypto.randomUUID(), token = tokenValue(), at = now.toISOString()
 await declareType(env, resourceType, schema, 'reviewed collector ' + revision, now)
 const registration = [
  env.DB.prepare("INSERT INTO connections(id,provider,label,account,api_base,granted_scopes,status,created_by,created_name,created_at,collector_token_hash,config_json) VALUES(?,?,?,?,?,?,'active',?,?,?,?,?)").bind(id, provider, label, label, env.AUTH_ORIGIN, JSON.stringify([permissions, 'one registered ' + subject + ' label']), actor.id, actor.name, at, await digest(token), JSON.stringify({ revision, reviewed_by: actor.name, reviewed_at: at, ...(staleDays ? { stale_days: Number(staleDays) } : {}) })),
  auditStatement(env, actor, 'collector.registered', 'connection:' + id, now, 'succeeded', revision, { revision }),
 ]
 if (provider === macProvider) {
  // Enrolled Macs stay in the test population even before their first read.
  await upsertResources(env, resourceType, schema, [{ uniqueId: id, displayName: label, attributes: {} }], { kind: 'source-observed', ref: provider + ':' + id, label }, false, now, registration)
  await runForType(env, resourceType, now)
 } else await env.DB.batch(registration)
 return { id, token }
}
export async function rotateCollector(env: Bindings, actor: Actor, id: string, now: Date) {
 const row = await requireConnection(env, id)
 if (!collectorProfile(row.provider)) throw new Refusal('Private collector not found.', 404)
 const token = tokenValue()
 await env.DB.batch([
  env.DB.prepare("UPDATE connections SET collector_token_hash=?,api_base=?,status='active',rotated_at=?,revoked_at=NULL,last_error='',last_attempt_at=CASE WHEN provider=? THEN NULL ELSE last_attempt_at END WHERE id=?").bind(await digest(token), env.AUTH_ORIGIN, now.toISOString(), macProvider, id),
  auditStatement(env, actor, 'collector.rotated', 'connection:' + id, now),
 ])
 return { id, token }
}
export async function authenticateCollector(env: Bindings, id: string, authorization: string | null): Promise<Connection | null> {
 if (!await capabilityAllowed(env,'collections',id)) return null
 const match = /^Bearer (evc_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')
 if (!match) return null
 return env.DB.prepare("SELECT * FROM connections WHERE id=? AND provider IN (?,?) AND status='active' AND collector_token_hash=?").bind(id, gitProvider, macProvider, await digest(match[1])).first<Connection>()
}
