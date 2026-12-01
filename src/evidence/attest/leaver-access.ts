import type { Bindings } from '../../auth.server'
import { manualReadbacks, type ManualReadback } from '../access/manual-readback'
import { Refusal } from '../upload'

// Freeze the latest reviewed matches in the same transaction as the departure.
// The departure itself supplies the accountable owner and due date.
export function leaverAccessItems(env: Bindings, person: string) {
 return env.DB.prepare(`
  INSERT INTO leaver_access_items(person_id,account_row_id)
  SELECT m.person_id,r.id
  FROM population_matches m
  JOIN population_rows r ON r.id=m.row_id
  JOIN population_uploads u ON u.id=r.upload_id
  JOIN people_departures d ON d.person_id=m.person_id
  WHERE m.person_id=? AND m.state='approved' AND u.kind='accounts'
   AND u.id=(SELECT id FROM population_uploads
    WHERE kind='accounts' AND source_system=u.source_system AND uploaded_at<=d.departed_at
    ORDER BY uploaded_at DESC,rowid DESC LIMIT 1)
 `).bind(person)
}

export async function leaverChecklist(env: Bindings, person: string) {
 const departure = await env.DB.prepare(`
  SELECT p.name,d.departed_at,d.recorded_by FROM people_departures d
  JOIN people p ON p.id=d.person_id WHERE d.person_id=?
 `).bind(person).first<{ name: string; departed_at: string; recorded_by: string }>()
 if (!departure) throw new Refusal('Departure not found.', 404)
 const due_date = departure.departed_at.slice(0, 10)
 const accounts = (await env.DB.prepare(`
  SELECT r.row_key AS account_key,u.source_system AS app,u.id,u.filename,u.uploaded_at,u.uploaded_name,u.as_of,
   COALESCE(json_extract(r.attributes_json,'$.name'),json_extract(r.attributes_json,'$.email'),r.row_key) AS account
  FROM leaver_access_items i
  JOIN population_rows r ON r.id=i.account_row_id
  JOIN population_uploads u ON u.id=r.upload_id
  WHERE i.person_id=? ORDER BY u.source_system,r.row_key
 `).bind(person).all<{ account_key: string; app: string; id: string; filename: string; uploaded_at: string; uploaded_name: string; as_of: string; account: string }>()).results
 const readbacks = accounts.length ? await env.DB.batch<ManualReadback>(accounts.map(account => {
  const since = account.as_of > due_date ? account.as_of : due_date
  return manualReadbacks(env, account.app, account.account_key, departure.departed_at, since)
 })) : []
 const items = accounts.map(({ app, account, account_key, ...original }, index) => {
  const provenance = 'manually-asserted' as const
  const history = readbacks[index].results.map(readback => ({ ...readback, provenance }))
  const initial = { ...original, result: 'matched-at-departure' as const, provenance }
  const proof = history.at(0) ?? initial
  const state = proof.result === 'removed' || proof.result === 'inactive' ? 'closed' : 'open'
  return { app, account, account_key, owner: departure.recorded_by, due_date, state, proof, history: [...history, initial] }
 })
 return { person: { id: person, name: departure.name, departed_at: departure.departed_at }, items }
}
