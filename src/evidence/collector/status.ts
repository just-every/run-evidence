import type { Bindings } from '../../auth.server'
import type { Connection } from '../connect/storage'
import { sourceAuthorityGap } from '../connect/source-authority'
import { fileVaultStale, macProvider } from './profile'

interface Check {
 started_at: string
 outcome: string | null
 coverage_json: string
}
export function recordedFileVault(check: Check) {
 const { filevault_enabled } = JSON.parse(check.coverage_json)
 return check.outcome === 'complete' && typeof filevault_enabled === 'boolean' ? filevault_enabled ? 'on' : 'off' : 'unknown'
}
export function fileVaultStatus(connection: Pick<Connection, 'id' | 'provider' | 'status' | 'config_json' | 'rotated_at' | 'last_success_at' | 'last_attempt_at'>, check: Check | undefined, now: Date) {
 const checkedAt = check?.started_at ?? null
 if (!check || sourceAuthorityGap(connection.id, [connection]) || fileVaultStale(check.started_at, now, connection.config_json)) return { status: 'unknown' as const, checkedAt }
 return { status: recordedFileVault(check), checkedAt }
}

type MacConnection = Parameters<typeof fileVaultStatus>[0] & { label: string }
export type FileVaultRow = ReturnType<typeof fileVaultStatus> & Pick<MacConnection, 'id' | 'label'>
export async function fileVaultRows(env: Bindings, now: Date): Promise<FileVaultRow[]> {
 const { results } = await env.DB.prepare(`
  SELECT c.id, c.label, c.provider, c.status, c.config_json, c.rotated_at, c.last_success_at, c.last_attempt_at,
         r.started_at, r.outcome, r.coverage_json FROM connections c
  LEFT JOIN collection_runs r ON r.id = (
   SELECT id FROM collection_runs WHERE connection_id=c.id AND finished_at IS NOT NULL ORDER BY started_at DESC, rowid DESC LIMIT 1
  ) WHERE c.provider=? ORDER BY c.label, c.id
 `).bind(macProvider).all<MacConnection & { started_at: string | null; outcome: string | null; coverage_json: string | null }>()
 return results.map(row => ({
  id: row.id, label: row.label,
  ...fileVaultStatus(row, row.started_at && row.coverage_json ? { started_at: row.started_at, outcome: row.outcome, coverage_json: row.coverage_json } : undefined, now),
 }))
}
