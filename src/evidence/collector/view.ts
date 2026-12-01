import { page, escape } from '../view'
import { slab, stateChip } from '../ui'
import { facts, table } from '../program/view'
import { collectionPeriodForm } from '../connect/report'
import { when } from '../format'
import type { Connection, runs } from '../connect/storage'
import { collectorProfile, defaultFileVaultStaleDays, fileVaultStaleDays, macProvider } from './profile'
import { fileVaultStatus, recordedFileVault } from './status'

const shellQuote = (v: string) => "'" + v.replaceAll("'", "'\"'\"'") + "'"
const sourceRoot = 'https://github.com/just-every/run-evidence/blob/main/scripts/'
const title = (mac: boolean) => mac ? 'Mac FileVault collector' : 'Private Git collector'
const probePath = (mac: boolean) => 'private-collector/' + (mac ? 'filevault.mjs' : 'git.mjs')
export function collectorSetup(owner: string, provider: string) {
 const profile = collectorProfile(provider)!
 const mac = provider === macProvider
 const setup = mac
  ? 'Enroll each unmanaged Mac separately. Install the read-only Node collector on that Mac and run it hourly with the token issued for that connection.'
  : 'Install the fixed-function Node collector on the computer that can read your private repository. Evidence never reaches into your private network or writes to Git.'
 const staleWindow = mac ? `<label>Mark FileVault unknown after (days)<input type="number" name="stale_days" min="1" max="365" value="${defaultFileVaultStaleDays}" required></label>` : ''
 return page(title(mac), slab(`<section aria-labelledby="collector-review">
  <h2 id="collector-review">Review and register a read-only collector</h2>
  <p class="panel-intro">${setup} <a href="${sourceRoot}private-collector.mjs">Review the CLI source</a> and its <a href="${sourceRoot}${probePath(mac)}">${mac ? 'FileVault probe' : 'Git reader'}</a> before registration.</p>
  ${facts([['Data sent', escape(profile.dataFields)], ['Purpose and custody', 'Compliance observations kept in this installation’s D1 and custody archives. No third-party collector or model receives them.'], ['Costs in USD', '$0 from Evidence. Your own hosting costs remain yours.'], ['Read permissions', escape(profile.permissions) + ' The receiving token can report only for this connection.'], ['Unsupported', escape(profile.unsupported)], ['Protocol', escape(profile.revision)]])}
  <form method="post" action="/app/collectors">
   <input type="hidden" name="profile" value="${profile.provider}">
   <label>${mac ? 'Mac' : 'Repository'} label<input name="label" required maxlength="120" placeholder="${mac ? 'Design team Mac' : 'Production service repository'}"></label>
   ${staleWindow}
   <label class="check"><input type="checkbox" name="reviewed" value="yes" required> I reviewed the fixed collector, its fields and read-only permissions.</label>
   <button>Register reviewed collector</button>
  </form>
 </section>`), 200, { owner, active: 'connections' })
}

export function privateCollectorPage(c: Connection, history: Awaited<ReturnType<typeof runs>>, owner: string, now: Date, origin: string, token?: string) {
 const profile = collectorProfile(c.provider)!
 const mac = c.provider === macProvider
 const shown = token ? `<div class="issued-token" role="status"><strong>Copy this collector token now.</strong><p>Shown once. Evidence keeps its SHA-256 fingerprint. Set it as EVIDENCE_COLLECTOR_TOKEN on the collector computer. Keep it out of command lines and archives.</p><code data-secret>${escape(token)}</code></div>` : ''
 const fileVault = mac ? fileVaultStatus(c, history.find(run => run.finished_at), now) : null
 const current: [string, string][] = fileVault ? [
  ['FileVault status', escape(fileVault.status)],
  ['Last FileVault check', when(fileVault.checkedAt) || 'never'],
  ['Stale window', `${fileVaultStaleDays(c.config_json)} days`],
 ] : []
 const setup = mac
  ? 'Run this command on the enrolled Mac. It reads FileVault status with fdesetup.'
  : 'Replace the repository path with the local path on the private computer. That path stays on that computer.'
 const cadence = mac
  ? 'Unreadable checks and checks past the stale window show as unknown. An off result stays in Collection runs after a later check reports on.'
  : 'Unreadable paths create failed runs and unknown results. Hourly tests become stale after 2½ hours without a successful read.'
 const headings = ['Source read', 'Outcome', ...(mac ? ['FileVault'] : []), 'Coverage', 'Revision']
 const rows = history.map(r => {
  const coverage = JSON.parse(r.coverage_json || '{}')
  return [
   when(r.started_at),
   stateChip(r.outcome ?? 'running') + (r.error_code ? `<br>${escape(r.error_code)}` : ''),
   ...(mac ? [escape(recordedFileVault(r))] : []),
   escape(`${coverage.resources_read ?? 0} of ${coverage.resources_expected ?? 1} ${mac ? 'enrolled Macs' : 'registered repositories'} read`),
   escape(r.connector_revision),
  ]
 })
 const details = slab(`<section aria-labelledby="private-facts">
  <h2 id="private-facts">${title(mac)}</h2><p><a href="/app/connections/${c.id}">Open registered connection</a></p>${shown}
  ${facts([[mac ? 'Mac label' : 'Repository label', escape(c.account)], ...current, ['Status', stateChip(c.status)], ['Last successful source read', when(c.last_success_at) || 'never'], [mac ? 'Last attempt with this token' : 'Last attempt received', when(c.last_attempt_at) || 'never'], ['Problem', escape(c.last_error || '—')], ['Reviewed profile', escape(profile.revision)], ['Authorized by', escape(c.created_name)], ['Data sent', escape(profile.dataFields)], ['Unsupported', escape(profile.unsupported)]])}
  <p>The token is valid only on this installation and connection. Rotate lost tokens here. Restored connections require a new token and explicit collection reauthorization.</p>
  <form method="post" action="/app/collectors/${c.id}/rotate"><button class="button-secondary">${c.status === 'active' ? 'Rotate collector token' : 'Reconnect collector'}</button></form>
  ${c.status !== 'revoked' ? `<form method="post" action="/app/connections/${c.id}/revoke"><button class="button-secondary">Revoke collector</button></form>` : ''}
 </section>`)
 const install = slab(`<section aria-labelledby="install-collector">
  <h2 id="install-collector">Install and run</h2>
  <p>Clone the Evidence source, review <code>scripts/private-collector.mjs</code> and <code>scripts/${probePath(mac)}</code>, and set EVIDENCE_COLLECTOR_TOKEN through your service’s private environment. ${setup}</p>
  <pre>node scripts/private-collector.mjs --origin ${escape(origin)} --connection ${c.id} --label ${escape(shellQuote(c.account))} ${mac ? '--filevault' : '--repository /absolute/path/to/repository'}</pre>
  <p>Run hourly with your local scheduler. For cron, use <code>0 * * * *</code> followed by the command with absolute paths. ${cadence}</p>
  <p><a href="${sourceRoot}private-collector.mjs">Collector source and --help</a> · <a href="/app/tests">Define a test over ${profile.resourceType}</a>${mac ? ' using <code>filevault_enabled</code> equals <code>true</code>.' : ''}</p>
 </section>`)
 return page(c.label, details + install + slab(`<section aria-labelledby="runs-title"><h2 id="runs-title">Collection runs</h2>${table(headings, rows, 'Private collector runs')}${collectionPeriodForm(c.id)}</section>`), 200, { owner, active: 'connections' })
}
