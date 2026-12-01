import type { Bindings } from '../../auth.server'

export interface ManualReadback {
 id: string
 filename: string
 uploaded_at: string
 uploaded_name: string
 as_of: string
 result: 'removed' | 'inactive' | 'still-listed'
}

// A stable account key is compared only within uploads of the same app.
// A blank or unrecognized status cannot establish that access ended.
// Keep admission order for equal timestamps using the retained upload links.
export function manualReadbacks(env: Bindings, source: string, account: string, after: string, sinceDate?: string) {
 const history = sinceDate !== undefined
 return env.DB.prepare(`
  ${history ? `WITH RECURSIVE lists AS (
   SELECT id,filename,uploaded_at,uploaded_name,as_of,previous_id
   FROM population_uploads WHERE kind='accounts' AND source_system=? AND uploaded_at>?
    AND as_of BETWEEN ? AND substr(uploaded_at,1,10)
  ), upload_order(id,depth) AS (
   SELECT u.id,0 FROM lists u WHERE NOT EXISTS (
    SELECT 1 FROM lists p WHERE p.id=u.previous_id AND p.as_of=u.as_of AND p.uploaded_at=u.uploaded_at
   )
   UNION ALL
   SELECT u.id,o.depth+1 FROM upload_order o JOIN lists p ON p.id=o.id
   JOIN lists u ON u.previous_id=p.id AND u.as_of=p.as_of AND u.uploaded_at=p.uploaded_at
  )` : ''}
  SELECT u.id,u.filename,u.uploaded_at,u.uploaded_name,u.as_of,
   CASE
    WHEN r.id IS NULL THEN 'removed'
    WHEN lower(json_extract(r.attributes_json,'$.status')) IN ('inactive','deactivated','suspended','removed') THEN 'inactive'
    ELSE 'still-listed'
   END AS result
  FROM ${history ? 'lists' : 'population_uploads'} u
  LEFT JOIN population_rows r ON r.upload_id=u.id AND r.row_key=?
  ${history ? `LEFT JOIN upload_order o ON o.id=u.id
  ORDER BY u.as_of DESC,u.uploaded_at DESC,o.depth DESC,(result='still-listed') DESC,u.id DESC` : `
  WHERE u.kind='accounts' AND u.source_system=? AND u.uploaded_at>?
  ORDER BY u.uploaded_at DESC,u.rowid DESC LIMIT 1`}
 `).bind(...(history ? [source, after, sinceDate, account] : [account, source, after]))
}
