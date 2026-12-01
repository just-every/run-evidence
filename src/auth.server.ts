import { grantsFor } from './evidence/authz/roles'
import { firstRunResponse } from './base/setup'
import { fontDocumentResponse } from './base/font-response'
import { createOperatorAuth, createAuthHandler, createSignInHandler, devNotFound, type AuthConfig } from './modules/operator-auth/index.mjs'
import { operatorMail } from './mail.server.mjs'
import { createOwnerClaimHandler } from './modules/owner-claim/index.mjs'
import branding from './branding.json'
import { auditedAuthentication } from './evidence/audit/auth'
import { loadSubjects, mfaFetch, ssoHooks, ssoProviders, type Subjects } from './evidence/authz/sso'
import { authFailurePage } from './evidence/member-frame'
import { acceptLocalInvitation, localLearnerEnabled, signOutLocalLearner } from './evidence/attest/local-learner'
import { auditStatement, readInput } from './evidence/door'
import { Refusal } from './evidence/upload'
import { headers, page } from './evidence/view'

// The edition's declared theme (public/rer-theme.css), as Base frames link it.
const theme = { href: '/rer-theme.css', productName: branding.name, accentColor: branding.primaryColor }

export interface Bindings {
 ASSETS?: Fetcher
 RER_DEPLOY_SOURCE?: string
 RER_DEPLOY_FINGERPRINT?: string
 RER_VERSION?: { id: string }
 DB: D1Database
 EXHIBITS: R2Bucket
 AUTH_ORIGIN: string
 AUTH_LOCAL?: string
 RER_DEV_ORIGIN?: string
 /** Local runtimes only: the checkout's key gate and dev identity switch. Deploy refuses both. */
 RER_DEV_KEY?: string
 RER_DEV_IDENTITY?: string
 RER_INSTALLATION_ID?: string
 RER_MANAGEMENT_ORIGIN?: string
 OWNER_EMAIL: string
 SESSION_SECRET: string
 SETUP_TOKEN?: string
 MAIL_PROVIDER?: 'none' | 'development' | 'rer' | 'resend' | 'sendgrid' | 'cloudflare'
 MAIL_RELAY_URL?: string
 MAIL_FROM?: string
 MAIL_API_KEY?: string
 MAIL_ACCOUNT_ID?: string
 RER_OWNER_CLAIM_ISSUER?: string
 RER_OWNER_CLAIM_INSTALLATION_ID?: string
 RER_OWNER_CLAIM_PUBLIC_KEYS?: string
 RER_DEMO?: string
 /** AUTH-001 single sign-on: each provider is offered only when all of its bindings exist. */
 OIDC_TRANSACTION_SECRET?: string
 /** SECURE-001 key custody: named keys as JSON, the key new secrets use, and the switch that retires the session-derived key. */
 CUSTODY_KEYS?: string
 CUSTODY_CURRENT?: string
 CUSTODY_SESSION_KEY_RETIRED?: string
 SSO_GOOGLE_CLIENT_ID?: string
 SSO_GOOGLE_CLIENT_SECRET?: string
 SSO_MICROSOFT_TENANT?: string
 SSO_MICROSOFT_CLIENT_ID?: string
 SSO_MICROSOFT_CLIENT_SECRET?: string
 SSO_OKTA_ISSUER?: string
 SSO_OKTA_CLIENT_ID?: string
 SSO_OKTA_PRIVATE_KEY?: string
}

export const runtimeBindings = (env: Bindings): Bindings => env.RER_DEV_ORIGIN && env.AUTH_LOCAL === 'true' ? { ...env, AUTH_ORIGIN: env.RER_DEV_ORIGIN } : env
export const authConfig = (env: Bindings): AuthConfig => ({ origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true', OWNER_EMAIL: env.OWNER_EMAIL, SESSION_SECRET: env.SESSION_SECRET, SETUP_TOKEN: env.SETUP_TOKEN, MAIL_FROM: env.MAIL_FROM, branding: { productName: branding.name, accentColor: branding.primaryColor, signInPath: '/signin', theme: theme.href } })
export function operatorAuth(env: Bindings, subjects: Subjects = {}) {
 const providers = ssoProviders(env, subjects), sso = providers.length > 0 && !!env.OIDC_TRANSACTION_SECRET
 return createOperatorAuth({ db: env.DB, config: { ...authConfig(env), ...(sso ? { providers, OIDC_TRANSACTION_SECRET: env.OIDC_TRANSACTION_SECRET } : {}) } as AuthConfig, mailSender: operatorMail(env), clientIp: request => request.headers.get('CF-Connecting-IP') ?? '', hooks: ssoHooks(env), ...(sso ? { fetch: mfaFetch(env) } : {}) })
}

// LOG-001: every write through the sign-in, first-run and owner-claim doors is
// audited with what it changed (src/evidence/audit/auth.ts).
export async function authResponse(request: Request, original: Bindings, clock: () => Date = () => new Date()): Promise<Response | null> {
 const env = runtimeBindings(original), url = new URL(request.url)
 if (url.pathname.startsWith('/__dev/')) return devNotFound()
 if (['/auth/local-learner', '/auth/local-learner/accept', '/auth/local-learner/signout'].includes(url.pathname)) return localLearnerResponse(request, env, url, clock)
 if (['GET', 'HEAD'].includes(request.method) && ['/app', '/setup'].includes(url.pathname)) {
  const session = await operatorAuth(env).getSession(request)
  if (session?.operator.role === 'member' && !(await grantsFor(env, session.operator.email)).length) return new Response(null, { status: 303, headers: { location: '/me', 'cache-control': 'no-store' } })
 }
 if (['GET', 'HEAD'].includes(request.method) || !(url.pathname.startsWith('/auth/') || url.pathname === '/signin' || url.pathname === '/setup')) return authAnswer(request, env, url)
 const session = await operatorAuth(env).getSession(request).catch(() => null)
 return auditedAuthentication(env, request, session ? { id: session.operator.id, name: session.operator.displayName } : null, clock, () => authAnswer(request, env, url))
}

async function authAnswer(request: Request, env: Bindings, url: URL): Promise<Response | null> {
 // Okta and Entra callbacks resolve their provider subject through the SCIM map.
 const subjects = url.pathname.startsWith('/auth/oidc/') ? await loadSubjects(env).catch(() => ({})) : {}
 // The shared server-rendered sign-in page: plain forms that work before any script.
 if (url.pathname === '/signin') {
  if (['GET', 'HEAD'].includes(request.method) && !url.searchParams.has('returnTo')) {
   const session = await operatorAuth(env, subjects).getSession(request)
   if (session?.operator.role === 'member' && !(await grantsFor(env, session.operator.email)).length) return new Response(null, { status: 303, headers: { location: '/me', 'cache-control': 'no-store' } })
  }
  const page = await createSignInHandler(operatorAuth(env, subjects), {
   defaultReturnTo: '/setup',
  })(request)
  if (page) return fontDocumentResponse(page)
 }
 if (url.pathname === '/auth/owner-claim' && env.RER_OWNER_CLAIM_PUBLIC_KEYS) {
  const claim = createOwnerClaimHandler({ db: env.DB, authConfig: authConfig(env), clientIp: request => request.headers.get('CF-Connecting-IP') ?? '', issuer: env.RER_OWNER_CLAIM_ISSUER ?? '', installationId: env.RER_OWNER_CLAIM_INSTALLATION_ID ?? '', appOrigin: env.AUTH_ORIGIN, expectedEmail: env.OWNER_EMAIL.toLowerCase(), publicKeys: JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS) })
  return fontDocumentResponse((await claim(request))!)
 }
 if (url.pathname.startsWith('/auth/')) {
  const response = await createAuthHandler(operatorAuth(env, subjects))(request)
  return response ? fontDocumentResponse(await authFailurePage(request, response)) : null
 }
 if (url.pathname === '/setup' || url.pathname === '/app' || url.pathname.startsWith('/app/')) {
  const setup = await firstRunResponse(request, env, operatorAuth(env), { theme })
  if (setup) return setup
 }
 return null
}

async function localLearnerResponse(request: Request, env: Bindings, url: URL, clock: () => Date) {
 if (!localLearnerEnabled(env) || url.origin !== env.AUTH_ORIGIN || request.headers.get('host')?.toLowerCase() !== url.host.toLowerCase()) return devNotFound()
 const previewPath = url.pathname === '/auth/local-learner'
 if (previewPath && ['GET', 'HEAD'].includes(request.method)) {
  const preview = await page('Open your compliance tasks', '<p>Continue to sign in with the local invitation from your owner.</p><p id="local-learner-hint">Open the full invitation link to continue.</p><form method="post" action="/auth/local-learner/accept"><input id="local-learner-invite" type="hidden" name="invitation"><button id="local-learner-accept" disabled>Open my tasks</button></form>', 200, { member: true, scripts: ['/local-learner.js'] })
  return request.method === 'HEAD' ? new Response(null, { headers: preview.headers }) : preview
 }
 const refusal = (error: string, status: number) => authFailurePage(request, Response.json({ error }, { status, headers }))
 if (previewPath || request.method !== 'POST') return refusal('method_not_allowed', 405)
 if (request.headers.get('origin') !== env.AUTH_ORIGIN || request.headers.get('sec-fetch-site') === 'cross-site') return refusal('invalid_origin', 403)
 const now = clock()
 try {
  let cookie: string | null
  if (url.pathname.endsWith('/signout')) cookie = await signOutLocalLearner(env, request, now)
  else {
   if (await operatorAuth(env).getSession(request)) return page('Use a fresh browser', '<p>Open the invitation in a private window or a fresh browser on this computer.</p>', 409, { member: true })
   try { cookie = await acceptLocalInvitation(env, request, (await readInput(request, 1024)).invitation, now) }
   catch (error) { if (!(error instanceof Refusal)) throw error; cookie = null }
   if (!cookie) {
    await auditStatement(env, { id: 'unauthenticated', name: 'Unauthenticated request', kind: 'system' }, 'auth.local-learner-refused', 'POST ' + url.pathname, now, 'refused', 'Invalid, expired, or already used invitation.').run()
    return page('Invitation unavailable', '<p role="alert">This invitation has expired, has already been used, or is no longer available. Ask your owner for a new link.</p>', 400, { member: true })
   }
  }
  return new Response(null, { status: 303, headers: { ...headers, location: '/me', 'set-cookie': cookie } })
 } catch {
  console.error('Local learner authentication storage unavailable')
  return refusal('storage_unavailable', 503)
 }
}
