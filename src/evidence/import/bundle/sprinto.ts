import { Refusal } from '../../upload'
import { parseCsv } from '../../tabular'
import { canonicalJson, sha256 } from '../base/provenance/identity'
import { classes } from './classes'
import { summarize, type ParsedBundle } from './parse'
import { Rows } from './rows'

export const SPRINTO_CSV_LIMIT = 2 * 1024 * 1024
export const sprintoSource = 'sprinto-controls.csv'

// The selectable Controls report columns shown in Sprinto's Reports documentation.
const columns = ['Control name', 'Status', 'Framework', 'Owner', 'Last checked']

export function parseSprinto(bytes: Uint8Array): ParsedBundle {
 if (bytes.length > SPRINTO_CSV_LIMIT) throw new Refusal('Sprinto Controls CSV must be at most 2 MiB.', 413)
 let text: string
 try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
 catch { throw new Refusal('The Sprinto CSV must be UTF-8 text.') }
 if (text.includes('\0')) throw new Refusal('The Sprinto CSV contains an invalid null character.')
 const table = parseCsv(text, { strict: true })
 const headers = new Map(table.headers.map(header => [header.toLowerCase(), header]))
 const missing = columns.filter(column => !headers.has(column.toLowerCase()))
 if (missing.length) throw new Refusal('Sprinto Controls CSV is missing columns: ' + missing.join(', ') + '.')
 if (!table.rows.length) throw new Refusal('The Sprinto Controls CSV has no control rows.')

 const rows = new Rows(new Map())
 const selected = new Set(columns.map(column => column.toLowerCase()))
 const extra = table.headers.filter(header => !selected.has(header.toLowerCase()))
 if (extra.length) rows.warnings.push('Columns retained in the original CSV only: ' + extra.join(', ') + '.')
 const cls = 'frameworks_controls', type = 'control'
 for (const [index, record] of table.rows.entries()) {
  const number = table.recordNumbers![index]
  const path = `${sprintoSource}#record=${number}`
  const value = (column: string) => record[headers.get(column.toLowerCase())!] || null
  const fields = {
   name: value('Control name'), status: value('Status'), framework: value('Framework'),
   owner: value('Owner'), last_checked: value('Last checked'),
  }
  if (!fields.name || Object.values(fields).some(field => field && field.length > 2000)) {
   rows.refuse(cls, type, `record-${number}`, path, `CSV record ${number} needs a control name and fields of at most 2,000 characters.`)
   continue
  }
  // Without provider IDs, fingerprint the whole row, including CSV-only fields.
  const id = sha256(canonicalJson(record))
  if (rows.has(cls, type, id)) {
   rows.refuse(cls, type, `record-${number}`, path, `CSV record ${number} duplicates an earlier control row.`)
   continue
  }
  rows.add(cls, type, id, path, fields)
 }

 for (const c of classes) {
  rows.absent.push({ class: c.id,
   what: c.id === cls ? 'Framework definitions, requirement mappings and provider control IDs are outside this report' : 'This class is outside the Sprinto Controls report',
   route: 'Use the manual route for these records.' })
 }
 return { provider: 'Sprinto', archive: bytes, files: rows.files, rows: rows.rows,
  summary: { ...summarize('Sprinto', rows, 'sprinto-controls-csv', bytes, null), files: 1 } }
}
