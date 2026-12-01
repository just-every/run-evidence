import { Refusal } from '../upload'
import type { ResourceSchema } from '../resources'
export const gitProvider = 'private-git'
export const windowsProvider = 'private-windows'
export const collectorProviders = [gitProvider, windowsProvider] as const
export const isCollector = (provider: unknown): provider is typeof collectorProviders[number] => provider === gitProvider || provider === windowsProvider

interface CollectorProfile {
 name: string; subject: string; revision: string; resourceType: string; schema: ResourceSchema
 dataFields: string; unsupported: string; scopes: string[]; error: string; problem: string
 validAttributes: (attributes: Record<string, unknown>) => boolean
}
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
export const profiles: Record<typeof collectorProviders[number], CollectorProfile> = {
 [gitProvider]: {
  name: 'Private Git collector', subject: 'repository', revision: 'private-git/v1', resourceType: 'private.git.repository',
  schema: { fields: { branches: 'number', heads: 'number', head: 'string', latest_commit_at: 'string', bare: 'boolean' }, required: ['branches', 'heads', 'bare'] },
  dataFields: 'Repository label, branch count, distinct branch-head count, HEAD commit ID and commit time, and bare-repository state. No file contents, authors, remote URL, repository path or credentials are sent.',
  unsupported: 'Hosted branch protection, required review/check policies, repository privacy, membership/MFA and dependency/secret alerts cannot be read from local Git. They stay unknown; attach manual evidence to the relevant control requirement or connect the hosting provider.',
  scopes: ['local Git metadata: read only', 'one registered repository label'],
  error: 'repository_unreadable',
  problem: 'Private repository could not be read. Check its local path and permissions; run the collector again.',
  validAttributes: a => exact(a, ['branches', 'heads', 'head', 'latest_commit_at', 'bare'])
   && Number.isSafeInteger(a.branches) && Number(a.branches) >= 0
   && Number.isSafeInteger(a.heads) && Number(a.heads) >= 0 && Number(a.heads) <= Number(a.branches)
   && typeof a.bare === 'boolean'
   && (a.head === null || typeof a.head === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(a.head))
   && (a.latest_commit_at === null || typeof a.latest_commit_at === 'string' && Number.isFinite(Date.parse(a.latest_commit_at)))
   && (a.head === null) === (a.latest_commit_at === null),
 },
 [windowsProvider]: {
  name: 'Windows BitLocker collector', subject: 'device', revision: 'private-windows/v1', resourceType: 'private.windows.device',
  schema: { fields: { protection_enabled: 'boolean' }, required: [] },
  dataFields: 'System-drive BitLocker protection on or off, read timestamp, protocol revision and outcome. An unreadable check sends a fixed failure code. No device label, drive letter, recovery keys, hardware identifiers or PowerShell diagnostics are sent.',
  unsupported: 'Other drives, password managers, endpoint protection, screen lock and OS version are unmeasured. Use manual evidence for those requirements.',
  scopes: ['system-drive BitLocker protection: read only', 'one enrolled device label'],
  error: 'bitlocker_unreadable',
  problem: 'System-drive BitLocker protection could not be read. Check that the BitLocker PowerShell module is available and the scheduled account can read it.',
  validAttributes: a => exact(a, ['protection_enabled']) && typeof a.protection_enabled === 'boolean',
 },
}

export function validateReport(provider: typeof collectorProviders[number], body: unknown, label: string, now: Date) {
 const profile = profiles[provider]
 if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal('Send one collector report.')
 const b = body as Record<string, unknown>, complete = b.outcome === 'complete', failed = b.outcome === 'failed'
 if ((!complete && !failed) || !exact(b, ['revision', 'outcome', 'observedAt', complete ? 'resource' : 'error']) || b.revision !== profile.revision) throw new Refusal('Unknown collector report revision or fields.')
 const observed = typeof b.observedAt === 'string' ? Date.parse(b.observedAt) : NaN
 if (!Number.isFinite(observed) || new Date(observed).toISOString() !== b.observedAt || observed > now.getTime() + 5 * 60000 || observed < now.getTime() - 3600000) throw new Refusal('The source read must be within the last hour, with at most five minutes of clock skew.')
 if (failed) { if (b.error !== profile.error) throw new Refusal('Unknown source failure.'); return { complete: false as const, observedAt: b.observedAt as string } }
 const r = b.resource as Record<string, unknown>, a = r?.attributes as Record<string, unknown>
 const addressed = r && (provider === windowsProvider ? exact(r, ['attributes']) : exact(r, ['uniqueId', 'displayName', 'attributes']) && r.uniqueId === label && r.displayName === label)
 if (!addressed || !a || typeof a !== 'object' || Array.isArray(a) || !profile.validAttributes(a)) throw new Refusal(`Report only the reviewed fields for this registered ${profile.subject}.`)
 return { complete: true as const, observedAt: b.observedAt as string, attributes: a }
}
