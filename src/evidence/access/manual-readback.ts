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
export function manualReadbacks(env: Bindings, source: string, account: string, after: string, sinceDate?: string) {
 return env.DB.prepare(`
  SELECT u.id,u.filename,u.uploaded_at,u.uploaded_name,u.as_of,
   CASE
    WHEN r.id IS NULL THEN 'removed'
    WHEN lower(json_extract(r.attributes_json,'$.status')) IN ('inactive','deactivated','suspended','removed') THEN 'inactive'
    ELSE 'still-listed'
   END AS result
  FROM population_uploads u
  LEFT JOIN population_rows r ON r.upload_id=u.id AND r.row_key=?
  WHERE u.kind='accounts' AND u.source_system=? AND u.uploaded_at>?
  ${sinceDate === undefined ? 'ORDER BY u.uploaded_at DESC,u.rowid DESC LIMIT 1' : 'AND u.as_of BETWEEN ? AND substr(u.uploaded_at,1,10) ORDER BY u.as_of DESC,u.uploaded_at DESC,u.rowid DESC'}
 `).bind(account, source, after, ...(sinceDate === undefined ? [] : [sinceDate]))
}
