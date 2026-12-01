import type { Bindings } from '../../auth.server'
import { devGate, isLoopbackHost } from '../../modules/operator-auth/index.mjs'
import { auditStatement, type Actor } from '../door'
import { tokenDigest } from '../review/storage'
import { Refusal } from '../upload'

export const invitationMinutes = 15
const sessionSeconds = 8 * 60 * 60
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
const validToken = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const localDigest = (env: Bindings, token: string) => tokenDigest(`${env.RER_DEV_KEY}:${token}`)
const eligible = `p.kind IN ('employee','contractor')
 AND NOT EXISTS (SELECT 1 FROM people_departures d WHERE d.person_id=p.id)
 AND NOT EXISTS (SELECT 1 FROM audit_identities a WHERE a.email=p.email)
 AND NOT EXISTS (SELECT 1 FROM scim_users s WHERE s.person_id=p.id OR s.email=p.email)
 AND NOT EXISTS (SELECT 1 FROM oa_domain_rules r WHERE r.domain=substr(p.email,instr(p.email,'@')+1))`

export function localLearnerEnabled(env: Bindings) {
 if (env.RER_INSTALLATION_ID && env.RER_MANAGEMENT_ORIGIN) {
  try { if (!isLoopbackHost(new URL(env.RER_MANAGEMENT_ORIGIN).hostname)) return false } catch { return false }
 }
 return env.RER_DEMO !== '1' && env.RER_DEV_IDENTITY !== 'off' && !!devGate({ key: env.RER_DEV_KEY, origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true' })
}

export async function issueLocalInvitation(env: Bindings, actor: Actor, personId: string, now: Date) {
 if (!localLearnerEnabled(env)) throw new Refusal('Local invitations are unavailable here.', 404)
 const token = randomToken(), expires = now.getTime() + invitationMinutes * 60_000
 // Reissuing replaces the outstanding link and ends any earlier local session.
 const issued = await env.DB.prepare(`INSERT INTO local_learner_invitations(person_id,issuer_id,invitation_hash,invitation_expires_at)
  SELECT p.id,o.id,?,? FROM people p JOIN oa_operators o ON o.id=? AND o.role='owner' AND o.status='active'
  WHERE p.id=? AND ${eligible}
  ON CONFLICT(person_id) DO UPDATE SET issuer_id=excluded.issuer_id,invitation_hash=excluded.invitation_hash,
   invitation_expires_at=excluded.invitation_expires_at,session_hash=NULL,session_expires_at=NULL
  RETURNING person_id`).bind(await localDigest(env, token), expires, actor.id, personId).first<{ person_id: string }>()
 if (!issued) throw new Refusal('This person is unavailable for local invitations.', 409)
 await auditStatement(env, actor, 'person.local-invited', 'person:' + personId, now).run()
 return { link: new URL('/auth/local-learner#invite=' + token, env.AUTH_ORIGIN).href, expires_at: new Date(expires).toISOString() }
}

const cookieName = (url: URL) => `evidence_learner_${url.port || (url.protocol === 'https:' ? '443' : '80')}`
const cookie = (url: URL, value: string, age: number) => `${cookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`
function readCookie(request: Request) {
 const prefix = cookieName(new URL(request.url)) + '='
 const values = request.headers.get('cookie')?.split(';').map(part => part.trim()).filter(part => part.startsWith(prefix)) ?? []
 const token = values[0]?.slice(prefix.length)
 return values.length === 1 && validToken(token) ? token : null
}

export async function acceptLocalInvitation(env: Bindings, request: Request, token: unknown, now: Date) {
 if (!validToken(token)) return null
 const session = randomToken(), at = now.getTime()
 const accepted = await env.DB.prepare(`UPDATE local_learner_invitations AS i SET session_hash=?,session_expires_at=?
  WHERE invitation_hash=? AND invitation_expires_at>? AND session_expires_at IS NULL
  AND EXISTS (SELECT 1 FROM oa_operators o WHERE o.id=i.issuer_id AND o.role='owner' AND o.status='active')
  AND EXISTS (SELECT 1 FROM people p WHERE p.id=i.person_id AND ${eligible}) RETURNING person_id`)
  .bind(await localDigest(env, session), at + sessionSeconds * 1000, await localDigest(env, token), at).first<{ person_id: string }>()
 if (!accepted) return null
 await auditStatement(env, { id: accepted.person_id, name: 'Local learner' }, 'auth.local-learner-signed-in', 'person:' + accepted.person_id, now).run()
 return cookie(new URL(request.url), session, sessionSeconds)
}

// Only the member door reads this cookie. It is never an operator session.
export async function localLearner(env: Bindings, request: Request, now: Date) {
 if (!localLearnerEnabled(env)) return null
 const token = readCookie(request)
 if (!token) return null
 return env.DB.prepare(`SELECT p.id,p.name,p.email,NULL AS departed_at FROM local_learner_invitations i
  JOIN people p ON p.id=i.person_id WHERE i.session_hash=? AND i.session_expires_at>? AND ${eligible}`)
  .bind(await localDigest(env, token), now.getTime()).first<{ id: string; name: string; email: string; departed_at: null }>()
}

export async function signOutLocalLearner(env: Bindings, request: Request, now: Date) {
 const token = readCookie(request)
 if (token) {
  // Keep the expiry as the consumed marker when clearing the session.
  const ended = await env.DB.prepare('UPDATE local_learner_invitations SET session_hash=NULL WHERE session_hash=? RETURNING person_id')
   .bind(await localDigest(env, token)).first<{ person_id: string }>()
  if (ended) await auditStatement(env, { id: ended.person_id, name: 'Local learner' }, 'auth.local-learner-signed-out', 'person:' + ended.person_id, now).run()
 }
 return cookie(new URL(request.url), '', 0)
}
