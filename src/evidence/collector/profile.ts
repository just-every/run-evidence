import { Refusal } from '../upload'
import type { ResourceSchema } from '../resources'

export const gitProvider = 'private-git'
export const macProvider = 'private-macos'
export const macResourceType = 'private.macos.device'
export const defaultFileVaultStaleDays = 14
type Attributes = Record<string, unknown>
interface Profile {
 provider: string
 revision: string
 resourceType: string
 schema: ResourceSchema
 subject: string
 dataFields: string
 permissions: string
 unsupported: string
 error: string
 errorMessage: string
 validateAttributes: (attributes: Attributes) => boolean
}
const exact = (v: Attributes, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const git: Profile = {
 provider: gitProvider,
 revision: 'private-git/v1',
 resourceType: 'private.git.repository',
 schema: { fields: { branches: 'number', heads: 'number', head: 'string', latest_commit_at: 'string', bare: 'boolean' }, required: ['branches', 'heads', 'bare'] },
 subject: 'repository',
 dataFields: 'Repository label, branch count, distinct branch-head count, HEAD commit ID and commit time, and bare-repository state. No file contents, authors, remote URL, repository path or credentials are sent.',
 permissions: 'Read metadata from one locally selected repository.',
 unsupported: 'Hosted branch protection, required review/check policies, repository privacy, membership/MFA and dependency/secret alerts cannot be read from local Git. They stay unknown; attach manual evidence to the relevant control requirement or connect the hosting provider.',
 error: 'repository_unreadable',
 errorMessage: 'Private repository could not be read. Check its local path and permissions; run the collector again.',
 validateAttributes: a => exact(a, ['branches', 'heads', 'head', 'latest_commit_at', 'bare']) &&
  Number.isSafeInteger(a.branches) && Number(a.branches) >= 0 && Number.isSafeInteger(a.heads) && Number(a.heads) >= 0 && Number(a.heads) <= Number(a.branches) &&
  typeof a.bare === 'boolean' && (a.head === null || typeof a.head === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(a.head)) &&
  (a.latest_commit_at === null || typeof a.latest_commit_at === 'string' && Number.isFinite(Date.parse(a.latest_commit_at))) &&
  (a.head === null) === (a.latest_commit_at === null),
}
const fileVault: Profile = {
 provider: macProvider,
 revision: 'private-macos/v1',
 resourceType: macResourceType,
 schema: { fields: { filevault_enabled: 'boolean' }, required: [] },
 subject: 'Mac',
 dataFields: 'The label you enter, check time, profile revision and either FileVault on/off or a fixed unreadable code. No hostname, serial number, username, files, command output or credentials are collected.',
 permissions: 'Run the macOS FileVault status command on the enrolled Mac.',
 unsupported: 'Password managers, endpoint protection, screen lock and OS version remain unknown. Use manual evidence for those checks.',
 error: 'filevault_unreadable',
 errorMessage: 'FileVault status could not be read. Check that fdesetup status works locally and run the collector again.',
 validateAttributes: a => exact(a, ['filevault_enabled']) && typeof a.filevault_enabled === 'boolean',
}
export const collectorProfile = (provider: unknown) => provider === gitProvider ? git : provider === macProvider ? fileVault : undefined
export function fileVaultStaleDays(config: string) {
 const { stale_days } = JSON.parse(config)
 return Number.isInteger(stale_days) && stale_days >= 1 && stale_days <= 365 ? Number(stale_days) : defaultFileVaultStaleDays
}
export function fileVaultStale(observedAt: string, now: Date, config: string) {
 const observed = Date.parse(observedAt)
 return !Number.isFinite(observed) || now.getTime() - observed >= fileVaultStaleDays(config) * 86400000
}

export function validateReport(profile: Profile, body: unknown, label: string, now: Date) {
 if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal('Send one collector report.')
 const b = body as Attributes, complete = b.outcome === 'complete', failed = b.outcome === 'failed'
 if ((!complete && !failed) || !exact(b, ['revision', 'outcome', 'observedAt', complete ? 'resource' : 'error']) || b.revision !== profile.revision) throw new Refusal('Unknown collector report revision or fields.')
 const observed = typeof b.observedAt === 'string' ? Date.parse(b.observedAt) : NaN
 if (!Number.isFinite(observed) || new Date(observed).toISOString() !== b.observedAt || observed > now.getTime() + 5 * 60000 || observed < now.getTime() - 3600000) throw new Refusal('The source read must be within the last hour, with at most five minutes of clock skew.')
 if (failed) {
  if (b.error !== profile.error) throw new Refusal('Unknown source failure.')
  return { complete: false as const, observedAt: b.observedAt as string }
 }
 const r = b.resource as Attributes, a = r?.attributes as Attributes
 if (!r || !exact(r, ['uniqueId', 'displayName', 'attributes']) || r.uniqueId !== label || r.displayName !== label || !a || typeof a !== 'object' || Array.isArray(a) || !profile.validateAttributes(a)) throw new Refusal(`Report only the reviewed fields and values for this registered ${profile.subject} label.`)
 return { complete: true as const, observedAt: b.observedAt as string, attributes: a }
}
