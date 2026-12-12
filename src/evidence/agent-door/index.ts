import { runtimeBindings, type Bindings } from '../../auth.server.ts'
import { admitted } from '../../base/setup-state.ts'
import { createAgentDoor, type Trust, type Capability, type AgentDoorOptions } from '../../modules/agent-door/index.ts'
import { createBusinessSettings } from '../../modules/business-settings/index.ts'
import { trust as validateBusinessTrust } from '../../modules/business-settings/validation.ts'
import surface from '../../../agent-surface.json'
import { currentNativeScopes, installationOwner, localCredential, nativePeople } from './native.ts'
import { nativeTools } from './tools.ts'

const paths = new Set([
 '/mcp', '/agents', '/api/rer/agent-policy', '/api/rer/agent-decisions', '/api/rer/agent-access/revoke', '/api/rer/business-settings',
 '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
])
const scopes = [...new Set(surface.tools.map(tool => tool.scope))]
const headers = { 'cache-control': 'no-store' }

function doorTrust(env: Bindings): Trust | null {
 const { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_PUBLIC_KEYS: keys } = env
 if (!issuer && !installationId && !keys) return null
 if (!issuer || !installationId || !keys) throw Error('Incomplete agent trust configuration')
 return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: JSON.parse(keys) }
}

export async function agentDoorResponse(request: Request, original: Bindings, clock: () => Date) {
 const { pathname } = new URL(request.url)
 if (!paths.has(pathname) && !pathname.startsWith('/agents/')) return null
 const env = runtimeBindings(original)
 if (!env.AUTH_ORIGIN) return Response.json({ code: 'agent_door_unavailable' }, { status: 503, headers })
 const origin = request.headers.get('origin')
 if (!admitted(request, env.AUTH_ORIGIN) || request.headers.get('sec-fetch-site') === 'cross-site' || origin && origin !== env.AUTH_ORIGIN) {
  return Response.json({ code: 'origin_refused' }, { status: 403, headers })
 }
 try {
  const trust = doorTrust(env)
  if (pathname === '/api/rer/business-settings') {
   const owner = await installationOwner(env.DB)
   if (!owner || !trust || !env.RER_BUSINESS_TRUST) return new Response(null, { status: 404, headers })
   const binding = validateBusinessTrust(env.RER_BUSINESS_TRUST)
   if (binding.issuer !== trust.issuer || binding.subject !== trust.installationId ||
    (binding.audience !== 'self-host' && binding.audience !== trust.appOrigin) ||
    (binding.email && binding.email !== owner.email) ||
    Object.entries(binding.keys).some(([id, key]) => ['kty', 'crv', 'x', 'y'].some(
     field => key[field as keyof JsonWebKey] !== trust.publicKeys[id]?.[field as keyof JsonWebKey]))) {
    return Response.json({ code: 'invalid_trust' }, { status: 503, headers })
   }
   const settings = createBusinessSettings({ db: env.DB, business: { settings: 1, values: ['display_name'] },
    trust: { ...binding, email: owner.email } })
   return await settings.handle(request)
  }
  return await createAgentDoor({
   db: env.DB, origin: env.AUTH_ORIGIN, seed: surface.seed, name: 'Evidence', specialist: surface.specialist,
   capabilities: surface.capabilities as Capability[], notTools: surface.notTools as AgentDoorOptions['notTools'],
   trust, people: nativePeople(env), tools: nativeTools(env), now: () => clock().getTime(),
   localCredentials: request => localCredential(env, request, clock(), scopes, surface.specialist),
   currentScopes: principal => currentNativeScopes(env, principal, clock(), scopes),
  }).handle(request)
 } catch {
  return Response.json({ code: 'agent_door_unavailable' }, { status: 503, headers })
 }
}
