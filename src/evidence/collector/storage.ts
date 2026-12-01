import { capabilityAllowed } from '../archive/capabilities'
import type { Bindings } from '../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../door'
import { digest } from '../api/tokens'
import { Refusal } from '../upload'
import { requireConnection, type Connection } from '../connect/storage'
import { collectorProfile, gitProfile, linuxProfile, sdkRevision, sdkType, sdkSchema } from './profile'
import { declareSemgrep } from '../vuln/semgrep'
import { semgrepRevision } from '../vuln/semgrep-profile'
import { declareType, prepareResourceUpsert } from '../resources'
import { catalogueStatements } from '../tests/storage'
import { runForType } from '../tests/engine'
const tokenValue = () => 'evc_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
export async function registerCollector(env: Bindings, actor: Actor, input: Input, now: Date) {
 if (input.reviewed !== 'yes') throw new Refusal('Review the installed fixed-function collector and its declared data before registration.')
 const semgrep = input.profile === 'semgrep'
 const profile = semgrep ? gitProfile : typeof input.profile === 'string' ? collectorProfile(input.profile) : input.profile === undefined ? gitProfile : undefined
 if (!profile) throw new Refusal('Choose a supported collector profile.')
 const { provider, revision, resourceType, schema } = profile
 const label = text(input, 'label', 120)
 if (!/^[\x21-\x7e][\x20-\x7e]{0,119}$/.test(label)) throw new Refusal('Use a printable ' + profile.subject.toLowerCase() + ' label.')
 const id = crypto.randomUUID(), token = tokenValue(), at = now.toISOString()
 const scan = !semgrep && profile === gitProfile && input.scan_ai_sdks === 'yes'
 const reviewedProfile = semgrep ? semgrepRevision : scan ? sdkRevision : revision
 const scopes = semgrep ? ['local Semgrep CE results: read only', 'one registered checkout and rules file'] : [...profile.scopes]
 if (scan) scopes.push('recognized AI SDK names from committed root package.json')
 if (semgrep) await declareSemgrep(env, now)
 else await declareType(env, resourceType, schema, 'reviewed collector ' + revision, now)
 if (scan) await declareType(env, sdkType, sdkSchema, 'reviewed collector ' + sdkRevision, now)
 const enrolled = profile === linuxProfile ? await prepareResourceUpsert(env, resourceType, schema,
  [{ uniqueId: id, displayName: label, attributes: { root_volume_encrypted: null } }],
  { kind: 'source-observed', ref: provider + ':' + id, label }, false, now) : null
 await env.DB.batch([
  env.DB.prepare("INSERT INTO connections(id,provider,label,account,api_base,granted_scopes,status,created_by,created_name,created_at,collector_token_hash,config_json) VALUES(?,?,?,?,?,?,'active',?,?,?,?,?)").bind(id, provider, label, label, env.AUTH_ORIGIN, JSON.stringify(scopes), actor.id, actor.name, at, await digest(token), JSON.stringify({ revision: reviewedProfile, reviewed_by: actor.name, reviewed_at: at })),
  auditStatement(env, actor, 'collector.registered', 'connection:' + id, now, 'succeeded', reviewedProfile, { revision: reviewedProfile }),
  ...(enrolled?.statements ?? []),
  ...await catalogueStatements(env, provider, actor, now),
 ])
 if (enrolled) await runForType(env, resourceType, now)
 return { id, token }
}
export async function rotateCollector(env: Bindings, actor: Actor, id: string, now: Date) {
 const row = await requireConnection(env, id)
 if (!collectorProfile(row.provider)) throw new Refusal('Private collector not found.', 404)
 const token = tokenValue()
 await env.DB.batch([
  env.DB.prepare("UPDATE connections SET collector_token_hash=?,api_base=?,status='active',rotated_at=?,revoked_at=NULL,last_error='' WHERE id=?").bind(await digest(token), env.AUTH_ORIGIN, now.toISOString(), id),
  env.DB.prepare("UPDATE resources SET observed_at=NULL WHERE source_kind='source-observed' AND source_ref=?").bind(row.provider + ':' + id),
  auditStatement(env, actor, 'collector.rotated', 'connection:' + id, now),
 ])
 await runForType(env, collectorProfile(row.provider)!.resourceType, now)
 return { id, token }
}
export async function authenticateCollector(env: Bindings, id: string, authorization: string | null): Promise<Connection | null> {
 if (!await capabilityAllowed(env,'collections',id)) return null
 const match = /^Bearer (evc_[A-Za-z0-9_-]{43})$/.exec(authorization ?? '')
 if (!match) return null
 return env.DB.prepare("SELECT * FROM connections WHERE id=? AND provider IN (?,?) AND status='active' AND collector_token_hash=?").bind(id, gitProfile.provider, linuxProfile.provider, await digest(match[1])).first<Connection>()
}
