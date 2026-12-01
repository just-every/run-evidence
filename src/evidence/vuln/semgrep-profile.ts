import { reportTime } from '../collector/profile'
import { Refusal } from '../upload'

export const semgrepRevision = 'private-semgrep/v1'
export const semgrepType = 'semgrep.finding'
export const semgrepFields = 'Registered label, scan time, checkout/rules and checked rule/file digests, scanned file count, and each finding’s rule ID, relative path, line, severity and match count. Source code, match excerpts, messages and scanner diagnostics stay local.'
export const semgrepIncomplete = 'Semgrep scan incomplete. Check the installed scanner, local rules, source files and scan limits, then rerun.'
export const severities = ['critical', 'high', 'medium', 'low'] as const

export type ScanFinding = {
 rule: string; path: string; line: number; severity: typeof severities[number]; matches: number
}
export type ScanReport = { observedAt: string } & (
 { complete: true; scope: string; filesScanned: number; checked: string[]; findings: ScanFinding[] } | { complete: false }
)
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const positive = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
function validFinding(v: unknown): v is ScanFinding {
 return object(v) && exact(v, ['rule', 'path', 'line', 'severity', 'matches']) &&
  typeof v.rule === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,179}$/.test(v.rule) &&
  typeof v.path === 'string' && v.path.length <= 240 && !/[\\:\u0000-\u001f\u007f]/.test(v.path) &&
  v.path.split('/').every(p => p && p !== '.' && p !== '..') &&
  severities.some(s => s === v.severity) && positive(v.line) && positive(v.matches)
}
export const findingKey = (finding: Pick<ScanFinding, 'path' | 'rule'>) => JSON.stringify([finding.path, finding.rule])

export function validateSemgrepReport(input: unknown, label: string, now: Date): ScanReport {
 const refused = () => new Refusal('Send only the reviewed Semgrep report fields for this registered label.')
 if (!object(input) || input.revision !== semgrepRevision || input.label !== label) throw refused()
 const observedAt = reportTime(input.observedAt, now)
 const base = ['revision', 'observedAt', 'label', 'outcome']
 if (input.outcome === 'failed' && exact(input, [...base, 'error']) && input.error === 'semgrep_incomplete') return { complete: false, observedAt }
 if (exact(input, [...base, 'scope', 'scanned', 'findings'])) throw new Refusal('Update the installed Semgrep collector to report coverage for each rule and file.', 409)
 const filesScanned = input.filesScanned
 if (input.outcome !== 'complete' || !exact(input, [...base, 'scope', 'filesScanned', 'checked', 'findings']) || !hash(input.scope) ||
     typeof filesScanned !== 'number' || !Number.isSafeInteger(filesScanned) || filesScanned < 0 || filesScanned > 1000 ||
     !Array.isArray(input.checked) || input.checked.length > 1000 || !input.checked.every(hash) ||
     (!filesScanned && input.checked.length !== 0) ||
     !Array.isArray(input.findings) || input.findings.length > 100 || !input.findings.every(validFinding) ||
     new Set(input.checked).size !== input.checked.length ||
     new Set(input.findings.map(findingKey)).size !== input.findings.length) throw refused()
 return { complete: true, observedAt, scope: input.scope, filesScanned, checked: input.checked, findings: input.findings }
}
