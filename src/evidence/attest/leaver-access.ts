import type { Bindings } from '../../auth.server'
import { manualReadbacks, type ManualReadback } from '../access/manual-readback'
import { Refusal } from '../upload'

// Freeze reviewed account matches in the same transaction as the departure.
// A replacement list keeps the match while that account key stays on the list.
export function leaverAccessItems(env: Bindings, person: string) {
 return env.DB.prepare(`
  WITH departure AS (
   SELECT person_id,departed_at FROM people_departures WHERE person_id=?
  ), lists AS (
   SELECT u.id,u.source_system,ROW_NUMBER() OVER (
    PARTITION BY u.source_system ORDER BY u.as_of DESC,u.uploaded_at DESC,u.rowid DESC
   ) AS recency
   FROM population_uploads u CROSS JOIN departure d
   WHERE u.kind='accounts' AND u.uploaded_at<=d.departed_at AND u.as_of<=substr(u.uploaded_at,1,10)
  ), decisions AS (
   SELECT l.source_system,r.row_key,l.recency,m.person_id,m.state,ROW_NUMBER() OVER (
    PARTITION BY l.source_system,r.row_key ORDER BY l.recency
   ) AS newest
   FROM lists l JOIN population_rows r ON r.upload_id=l.id
   JOIN population_matches m ON m.row_id=r.id CROSS JOIN departure d
   WHERE m.state IN ('approved','rejected') AND m.decided_at<=d.departed_at
  )
  INSERT INTO leaver_access_items(person_id,account_row_id)
  SELECT d.person_id,r.id
  FROM departure d JOIN decisions m ON m.person_id=d.person_id
  JOIN lists l ON l.source_system=m.source_system AND l.recency=1
  JOIN population_rows r ON r.upload_id=l.id AND r.row_key=m.row_key
  WHERE m.newest=1 AND m.state='approved'
   AND NOT EXISTS (
    SELECT 1 FROM lists between_lists
    LEFT JOIN population_rows seen ON seen.upload_id=between_lists.id AND seen.row_key=m.row_key
    WHERE between_lists.source_system=m.source_system AND between_lists.recency<m.recency AND seen.id IS NULL
   )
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
 const readbacks: D1Result<ManualReadback>[] = []
 for (let offset = 0; offset < accounts.length; offset += 100) {
  const statements = accounts.slice(offset, offset + 100).map(account => manualReadbacks(
   env, account.app, account.account_key, departure.departed_at, due_date,
  ))
  readbacks.push(...await env.DB.batch<ManualReadback>(statements))
 }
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
