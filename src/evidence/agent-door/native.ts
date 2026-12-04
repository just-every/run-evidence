import { operatorAuth, type Bindings } from '../../auth.server.ts'
import { operatorAuthPeople, ToolRefusal, type PeopleAdapter, type Principal, type ToolContext } from '../../modules/agent-door/index.ts'
import { active, grant } from '../agent/storage.ts'
import type { TokenGrant } from '../agent/types.ts'

export function installationOwner(db: D1Database) {
 return db.prepare(`SELECT o.id, o.email, o.version FROM oa_bootstrap b JOIN oa_operators o ON b.claim_id=o.id
  WHERE b.singleton=1 AND o.role='owner' AND o.status='active'`).first<{ id: string; email: string; version: number }>()
}

export function nativePeople(env: Bindings): PeopleAdapter {
 const auth = operatorAuth(env)
 const shared = operatorAuthPeople({ db: env.DB, async session(request) {
  const session = await auth.getSession(request)
  return session && ['native', 'dev'].includes(session.kind) ? session : null
 } })
 return {
  ...shared,
  async person(id) { return id === (await installationOwner(env.DB))?.id ? shared.person(id) : null },
  async session(request) {
   const person = await shared.session(request)
   return person?.id === (await installationOwner(env.DB))?.id ? person : null
  },
  async sponsor(claims) {
   const person = await shared.sponsor(claims)
   return person?.id === (await installationOwner(env.DB))?.id ? person : null
  },
 }
}

export async function localCredential(env: Bindings, request: Request, now: Date, scopes: string[], specialist: string) {
 const secret = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('authorization') ?? '')?.[1]
 if (!secret) return null
 const token = await grant(env, secret)
 if (!active(token, now)) return null
 const sponsor = await installationOwner(env.DB)
 if (!sponsor || sponsor.id !== token.created_by) return null
 // Base retains this agent identity in the approval while refreshing the person at execution.
 const agent = { id: token.id, name: token.label, specialist, sponsorVersion: sponsor.version }
 return { sponsor: { id: sponsor.id }, clientId: token.id, agent, scopes }
}

export async function currentNativeScopes(env: Bindings, principal: Principal, now: Date, scopes: string[]) {
 if (principal.source !== 'local') return principal.scopes
 const { agent, clientId, person } = principal
 const version = 'sponsorVersion' in agent ? agent.sponsorVersion : undefined
 if (!clientId || clientId !== agent.id || typeof version !== 'number' || !Number.isSafeInteger(version)) return []
 const token = await env.DB.prepare(`SELECT t.* FROM agent_tokens t
  JOIN oa_operators o ON o.id=t.created_by
  JOIN oa_bootstrap b ON b.claim_id=o.id AND b.singleton=1
  WHERE t.id=? AND o.id=? AND o.version=? AND o.role='owner' AND o.status='active'`)
  .bind(clientId, person.id, version).first<TokenGrant>()
 return active(token, now) ? scopes : []
}

export async function preparationGrant(env: Bindings, ctx: ToolContext) {
 if (ctx.consent !== undefined || !ctx.clientId || ctx.clientId !== ctx.agent.id) throw new ToolRefusal('native_credential_required')
 const token = await env.DB.prepare('SELECT * FROM agent_tokens WHERE id=? AND created_by=?').bind(ctx.clientId, ctx.person.id).first<TokenGrant>()
 if (!active(token, new Date(ctx.now()))) throw new ToolRefusal('native_credential_required')
 return token
}
