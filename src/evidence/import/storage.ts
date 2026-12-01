import type { Bindings } from '../../auth.server'
import { Refusal } from '../upload'
import { canonicalJson, sha256 } from './base/provenance/identity'
import { createD1ImportJob, planD1Import, readD1ImportJob } from './base/d1/jobs'
import { applyD1ImportBatches } from './base/d1/apply'
import { undoD1Import, rollbackD1Import } from './base/d1/reverse'
import { importContext } from './context'
import { importInputs, targetId } from './plan'
import { parseArchive } from './manifest'
import { bundleInputs, existingPeople, type BundleMapping } from './bundle/plan'
import { parseBundle, type ParsedBundle } from './bundle/parse'
import { parseVantaDocuments, VANTA_DOCUMENTS } from './bundle/vanta-documents'
import type { Provider } from './bundle/classes'
import type { Mapping, ReceiptValue, Review } from './types'
export type ImportSource = Provider | typeof VANTA_DOCUMENTS
type Session={id:string;operatorId:string;operator:{displayName:string}}
export const reviews=async(env:Bindings)=>(await env.DB.prepare('SELECT * FROM import_reviews ORDER BY staged_at DESC,id').all<Review>()).results
export async function reviewById(env:Bindings,id:string,actor:string){const row=await env.DB.prepare('SELECT * FROM import_reviews WHERE id=?').bind(id).first<Review>();if(!row)throw new Refusal('Import not found.',404);if(row.actor_id!==actor)throw new Refusal('This import belongs to another owner identity and is retained as history.',403);return row}
