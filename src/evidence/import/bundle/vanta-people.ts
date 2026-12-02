import { Refusal } from '../../upload'
import { parseCsv } from '../../tabular'
import { checkVantaCredentials } from './check'
import { classes } from './classes'
import { summarize, type ParsedBundle } from './parse'
import { Rows } from './rows'

export const VANTA_PEOPLE = 'vanta-people-csv'
export const vantaPeopleSource = 'vanta-people.csv'
export const VANTA_CSV_LIMIT = 2 * 1024 * 1024

export function parseVantaPeople(archive: Uint8Array): ParsedBundle {
 if (archive.length > VANTA_CSV_LIMIT) throw new Refusal('Vanta People CSV must be at most 2 MiB.', 413)
 let text: string
 try { text = new TextDecoder('utf-8', { fatal: true }).decode(archive) }
 catch { throw new Refusal('Vanta People CSV must be UTF-8.') }
 if (text.includes('\0')) throw new Refusal('Vanta People CSV contains an invalid null character.')
 const table = parseCsv(text, { strict: true, preserveCells: true })
 const headers = new Map(table.headers.map(h => [h.trim().toLowerCase(), h]))
 const header = (...names: string[]) => names.map(name => headers.get(name)).find(name => name !== undefined)
 const email = header('email', 'email address', 'work email', 'employee email')
 const name = header('name', 'display name', 'full name', 'employee name')
 const first = header('first name'), last = header('last name'), personId = header('person id', 'id')
 if (!email || !(name || first && last)) throw new Refusal('Vanta People CSV needs an email column and a name (or first and last name).')
 if (!table.rows.length) throw new Refusal('Vanta People CSV has no personnel rows.')
 const rows = new Rows(new Map())
 for (const [index, record] of table.rows.entries()) {
  checkVantaCredentials(record)
  const number = table.recordNumbers![index], path = vantaPeopleSource + '#record=' + number
  const display = name ? record[name] : [record[first!], record[last!]].filter(Boolean).join(' ')
  const id = personId ? record[personId] : 'record-' + number
  const address = record[email].trim()
  if (!id.trim() || !display.trim() || address.length > 254 || !/^[^\s@<>\x00-\x1f]+@[^\s@<>\x00-\x1f]+\.[^\s@<>\x00-\x1f]+$/.test(address)) {
   rows.refuse('people', 'person', id.trim() || path, path, 'This personnel row has an unusable ID, name or email address.')
   continue
  }
  rows.add('people', 'person', id, path, { source_record: record, email: address, display_name: display })
 }
 for (const c of classes) rows.absent.push({ class: c.id,
  what: c.id === 'people' ? 'Personnel CSV does not establish sign-in access or subscription consent' : 'Outside the personnel export',
  route: 'Use the corresponding Vanta API pages or the manual route.' })
 return { provider: 'Vanta', archive, files: rows.files, rows: rows.rows,
  summary: { ...summarize('Vanta', rows, VANTA_PEOPLE, archive, null), files: 1 } }
}
