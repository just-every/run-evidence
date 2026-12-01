import { capabilityAllowed } from '../archive/capabilities'
import type { Bindings } from '../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../door'
import { digest } from '../api/tokens'
import { Refusal } from '../upload'
import { requireConnection, type Connection } from '../connect/storage'
import { revision, resourceType, schema, sdkRevision, sdkSchema, sdkType } from './profile'
import { declareType } from '../resources'
import { declareSemgrep } from '../vuln/semgrep'
import { semgrepRevision } from '../vuln/semgrep-profile'
export const provider = 'private-git'
const tokenValue = () => 'evc_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
export async function registerCollector(env: Bindings, actor: Actor, input: Input, now: Date) {
 if (input.reviewed !== 'yes') throw new Refusal('Review the installed fixed-function collector and its declared data before registration.')
 const profile = input.profile === 'semgrep' ? semgrepRevision : revision
 if (input.profile !== undefined && input.profile !== 'semgrep') throw new Refusal('Unknown private collector profile.')
 const label = text(input, 'label', 120)
 if (!/^[\x21-\x7e][\x20-\x7e]{0,119}$/.test(label)) throw new Refusal('Use a printable repository label.')
 const id = crypto.randomUUID(), token = tokenValue(), at = now.toISOString()
 const scan = profile !== semgrepRevision && input.scan_ai_sdks === 'yes'
 const reviewedProfile = scan ? sdkRevision : profile
 const scopes = profile === semgrepRevision ? ['local Semgrep CE results: read only', 'one registered checkout and rules file'] : ['local Git metadata: read only', 'one registered repository label']
 if (scan) scopes.push('recognized AI SDK names from committed root package.json')
 if (profile === semgrepRevision) await declareSemgrep(env, now)
 else await declareType(env, resourceType, schema, 'reviewed collector ' + revision, now)
 if (scan) await declareType(env, sdkType, sdkSchema, 'reviewed collector ' + sdkRevision, now)
 await env.DB.batch([
  env.DB.prepare("INSERT INTO connections(id,provider,label,account,api_base,granted_scopes,status,created_by,created_name,created_at,collector_token_hash,config_json) VALUES(?,?,?,?,?,?,'active',?,?,?,?,?)").bind(id, provider, label, label, env.AUTH_ORIGIN, JSON.stringify(scopes), actor.id, actor.name, at, await digest(token), JSON.stringify({ revision: reviewedProfile, reviewed_by: actor.name, reviewed_at: at })),
  auditStatement(env, actor, 'collector.registered', 'connection:' + id, now, 'succeeded', reviewedProfile, { revision: reviewedProfile }),
 ])
 return { id, token }
}
export async function rotateCollector(env: Bindings, actor: Actor, id: string, now: Date) {
 const row = await requireConnection(env, id)
 if (row.provider !== provider) throw new Refusal('Private collector not found.', 404)
 const token = tokenValue()
 await env.DB.batch([
  env.DB.prepare("UPDATE connections SET collector_token_hash=?,api_base=?,status='active',rotated_at=?,revoked_at=NULL,last_error='' WHERE id=?").bind(await digest(token), env.AUTH_ORIGIN, now.toISOString(), id),
  auditStatement(env, actor, 'collector.rotated', 'connection:' + id, now),
 ])
 return { id, token }
}
export async function authenticateCollector(env: Bindings, id: string, authorization: string | null): Promise<Connection | null> {
 if (!await capabilityAllowed(env,'collections',id)) return null
 const match = /^Bearer (evc_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')
 if (!match) return null
 return env.DB.prepare("SELECT * FROM connections WHERE id=? AND provider=? AND status='active' AND collector_token_hash=?").bind(id, provider, await digest(match[1])).first<Connection>()
}
