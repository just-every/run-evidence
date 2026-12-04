import { operatorAuth, type Bindings } from '../../auth.server.ts'
import { operatorAuthPeople, ToolRefusal, type PeopleAdapter, type ToolContext } from '../../modules/agent-door/index.ts'
import { active, grant } from '../agent/storage.ts'
import type { TokenGrant } from '../agent/types.ts'

export function installationOwner(db: D1Database) {
 return db.prepare(`SELECT o.id, o.email FROM oa_bootstrap b JOIN oa_operators o ON b.claim_id=o.id
  WHERE b.singleton=1 AND o.role='owner' AND o.status='active'`).first<{ id: string; email: string }>()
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
 return { sponsor: { id: token.created_by }, clientId: token.id, agent: { id: token.id, name: token.label, specialist }, scopes }
}

export async function preparationGrant(env: Bindings, ctx: ToolContext) {
 if (ctx.consent !== undefined || !ctx.clientId || ctx.clientId !== ctx.agent.id) throw new ToolRefusal('native_credential_required')
 const token = await env.DB.prepare('SELECT * FROM agent_tokens WHERE id=? AND created_by=?').bind(ctx.clientId, ctx.person.id).first<TokenGrant>()
 if (!active(token, new Date(ctx.now()))) throw new ToolRefusal('native_credential_required')
 return token
}
