import { Refusal } from '../upload'
import type { ResourceSchema } from '../resources'
interface Profile {
 provider: string
 revision: string
 resourceType: string
 schema: ResourceSchema
 title: string
 subject: string
 plural: string
 example: string
 script: string
 flags: string
 dataFields: string
 unsupported: string
 scopes: string[]
 error: string
 problem: string
 valid(attributes: Record<string, unknown>): boolean
}

export const gitProfile: Profile = {
 provider: 'private-git',
 revision: 'private-git/v1',
 resourceType: 'private.git.repository',
 schema: { fields: { branches: 'number', heads: 'number', head: 'string', latest_commit_at: 'string', bare: 'boolean' }, required: ['branches', 'heads', 'bare'] },
 title: 'Private Git collector',
 subject: 'Repository',
 plural: 'repositories',
 example: 'Production service repository',
 script: 'git.mjs',
 flags: '--repository /absolute/path/to/repository',
 dataFields: 'Repository label, branch count, distinct branch-head count, HEAD commit ID and commit time, and bare-repository state. No file contents, authors, remote URL, repository path or credentials are sent.',
 unsupported: 'Hosted branch protection, required review/check policies, repository privacy, membership/MFA and dependency/secret alerts cannot be read from local Git. They stay unknown; attach manual evidence to the relevant control requirement or connect the hosting provider.',
 scopes: ['local Git metadata: read only', 'one registered repository label'],
 error: 'repository_unreadable',
 problem: 'Private repository could not be read. Check its local path and permissions; run the collector again.',
 valid: a => exact(a, ['branches', 'heads', 'head', 'latest_commit_at', 'bare']) &&
  Number.isSafeInteger(a.branches) && Number(a.branches) >= 0 && Number.isSafeInteger(a.heads) && Number(a.heads) >= 0 && Number(a.heads) <= Number(a.branches) &&
  typeof a.bare === 'boolean' && (a.head === null || typeof a.head === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(a.head)) &&
  (a.latest_commit_at === null || typeof a.latest_commit_at === 'string' && Number.isFinite(Date.parse(a.latest_commit_at))) && (a.head === null) === (a.latest_commit_at === null),
}

export const linuxProfile: Profile = {
 provider: 'linux-root',
 revision: 'linux-root/v1',
 resourceType: 'linux.device',
 schema: { fields: { root_volume_encrypted: 'boolean' }, required: [] },
 title: 'Linux laptop encryption',
 subject: 'Laptop',
 plural: 'laptops',
 example: 'Design team laptop',
 script: 'linux.mjs',
 flags: '--linux-root',
 dataFields: 'Enrolled laptop label, read time, and whether the mounted root volume is encrypted, or a fixed unreadable status. Mount paths, disk identifiers, file contents and command output stay on the laptop.',
 unsupported: 'Reads root-volume encryption on supported Linux block devices only. Other volumes, hardware encryption, screen lock, OS version, password managers and endpoint protection require separate proof.',
 scopes: ['Linux root-volume encryption: read only', 'one enrolled laptop label'],
 error: 'root_encryption_unreadable',
 problem: 'Root-volume encryption could not be determined. Attach manual proof or run the collector again once the root block devices can be read.',
 valid: a => exact(a, ['root_volume_encrypted']) && typeof a.root_volume_encrypted === 'boolean',
}

export const collectorProfile = (provider: string) => [gitProfile, linuxProfile].find(profile => profile.provider === provider)
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
export function validateReport(body: unknown, label: string, now: Date, profile: Profile) {
 if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal('Send one collector report.')
 const b = body as Record<string, unknown>, complete = b.outcome === 'complete', failed = b.outcome === 'failed'
 if ((!complete && !failed) || !exact(b, ['revision', 'outcome', 'observedAt', complete ? 'resource' : 'error']) || b.revision !== profile.revision) throw new Refusal('Unknown collector report revision or fields.')
 const observed = typeof b.observedAt === 'string' ? Date.parse(b.observedAt) : NaN
 if (!Number.isFinite(observed) || new Date(observed).toISOString() !== b.observedAt || observed > now.getTime() + 5 * 60000 || observed < now.getTime() - 3600000) throw new Refusal('The source read must be within the last hour, with at most five minutes of clock skew.')
 if (failed) { if (b.error !== profile.error) throw new Refusal('Unknown source failure.'); return { complete: false as const, observedAt: b.observedAt as string } }
 const r = b.resource as Record<string, unknown>, a = r?.attributes as Record<string, unknown>
 if (!r || !exact(r, ['uniqueId', 'displayName', 'attributes']) || r.uniqueId !== label || r.displayName !== label || !a || typeof a !== 'object' || Array.isArray(a) || !profile.valid(a)) throw new Refusal('Report only the reviewed fields for this registered label.')
 return { complete: true as const, observedAt: b.observedAt as string, attributes: a }
}
