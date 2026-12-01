import { Refusal } from '../../upload'
import { unzip } from '../zip'
import { classes } from './classes'
import { summarize, type ParsedBundle } from './parse'
import { Rows } from './rows'

export const VANTA_DOCUMENTS = 'vanta-documents'

// Vanta Documents → Export All downloads the files themselves, without a
// control manifest. The ZIP paths identify files within this one export.
export function parseVantaDocuments(archive: Uint8Array): ParsedBundle {
 const files = unzip(archive)
 if (!files.size) throw new Refusal('The Vanta Documents ZIP contains no files.')
 const rows = new Rows(files)
 for (const path of files.keys()) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const file = rows.bytes(path, name)
  rows.add('exhibits', 'document file', path, path, { name, path }, 'admit', undefined, file)
 }
 for (const c of classes) rows.absent.push({
  class: c.id,
  what: c.id === 'exhibits' ? 'Vanta record IDs, owners, timestamps and evidence links are outside the Documents export' : 'This record class is outside the Vanta Documents export',
  route: 'Use a Vanta API pages ZIP where a corresponding API is available, or use the manual route.',
 })
 return { provider: 'Vanta', archive, files, rows: rows.rows, summary: summarize('Vanta', rows, VANTA_DOCUMENTS, archive, null) }
}
