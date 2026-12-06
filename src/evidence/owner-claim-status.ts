import { runtimeBindings, type Bindings } from '../auth.server'
import { OWNER_CLAIM_STATUS_PATH, ownerClaimStatusResponse } from '../base/owner-claim-status'
import { verifyRerGrant } from '../modules/import-kit/src/door/grants.ts'

/**
 * POST /api/rer/owner-claim-status: Run Edit Run's app.verify_owner read of this installation's native owner, answered by
 * Base's shared handler (src/base/owner-claim-status.ts) under the deploy's Business trust. An unpaired deploy (no
 * RER_OWNER_CLAIM_PUBLIC_KEYS) answers 404. Evidence has no Business import door, so the read reports it closed.
 */
export function ownerClaimStatus(request: Request, original: Bindings) {
 if (new URL(request.url).pathname !== OWNER_CLAIM_STATUS_PATH) return null
 const env = runtimeBindings(original)
 return ownerClaimStatusResponse(request, {
  trust: () => env.RER_OWNER_CLAIM_PUBLIC_KEYS ? { issuer: env.RER_OWNER_CLAIM_ISSUER ?? '', installationId: env.RER_OWNER_CLAIM_INSTALLATION_ID ?? '',
   appOrigin: env.AUTH_ORIGIN, expectedEmail: env.OWNER_EMAIL, publicKeys: JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS) } : null,
  verify: verifyRerGrant, db: env.DB, deployment: env,
 })
}
