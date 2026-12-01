import { when } from '../../format'
import { escape as e, page } from '../../view'
import { iconTile, slab, stateChip } from '../../ui'
import type { ImportJob } from '../base/types'
import type { Review } from '../types'
import { classes, type SourceRow } from './classes'
import type { BundleSummary, IdentityGroup } from './parse'
import { classLabel, type ImportedRecord, type Reconciled } from './records'
import type { BundleMapping } from './plan'
import { VANTA_DOCUMENTS } from './vanta-documents'
const render = (title: string, body: string, owner?: string) => page(title, body, 200, { active: 'import', owner, className: 'import-pages', styles: ['/review.css'] })
export const reconciliationTable = (counts: Reconciled[], approved: boolean) => {
 const pending = counts.some(c=>c.pending), mapped = counts.some(c=>c.mapped_existing)
 return `<table class="import-evidence import-reconciliation"><thead><tr><th>Record class</th><th>In the export</th><th>${approved ? 'Admitted' : 'Will be admitted'}</th>${mapped ? '<th>Mapped to existing</th>' : ''}<th>Not admitted</th><th>Refused</th>${pending ? '<th>Pending admission</th>' : ''}${approved ? '<th>Live links</th>' : ''}</tr></thead><tbody>${counts.map(c => `<tr data-class="${e(c.id)}"><td data-label="Record class">${c.source ? `<a href="?class=${e(c.id)}#records">${e(c.label)}</a>` : e(c.label)}</td><td data-label="In the export">${c.source}</td><td data-label="${approved?'Admitted':'Will be admitted'}">${c.admitted}</td>${mapped?`<td data-label="Mapped to existing">${c.mapped_existing}</td>`:''}<td data-label="Not admitted">${c.unsupported}</td><td data-label="Refused">${c.refused}</td>${pending?`<td data-label="Pending admission">${c.pending}</td>`:''}${approved ? `<td data-label="Live links">${c.active}${c.unlinked ? ` (${c.unlinked} unlinked by undo)` : ''}</td>` : ''}</tr>`).join('')}</tbody></table>`
}
const words = (value: string) => value.replaceAll('_',' ').replaceAll('-',' ')
const recordName = (r: ImportedRecord) => {
 const fields = r.fields && typeof r.fields === 'object' && !Array.isArray(r.fields) ? r.fields : {}
 for (const key of ['display_name','name','title','policy_name','question','description','email']) if (typeof fields[key] === 'string' && fields[key] && fields[key]!==r.source_id) return String(fields[key])
 return r.file?.name ?? `${words(r.type)} — name not recorded`
}

const kept = (rows: Reconciled[]) => `<ul class="import-fields">${rows.filter(c => Object.keys(c.fields).length).map(c => `<li data-class="${e(c.id)}"><strong>${e(c.label)}</strong>: ${Object.entries(c.fields).map(([t, f]) => `${e(words(t))} keeps ${f.map(x => `${e(words(x))}`).join(' ')}`).join('; ')}</li>`).join('')}</ul>`
