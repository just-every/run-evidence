import { page, escape } from '../view'
import { slab, stateChip } from '../ui'
import { facts, table } from '../program/view'
import { when } from '../format'
import type { Connection, runs } from '../connect/storage'
import { sourceAuthorityGap } from '../connect/source-authority'
import { sourceReadStale } from '../tests/storage'
import { collectorProviders, gitProvider, profiles, windowsProvider } from './profile'

const shellQuote = (v: string) => "'" + v.replaceAll("'", "'\"'\"'") + "'"
const sourceRoot = 'https://github.com/just-every/run-evidence/blob/main/scripts'
const source = sourceRoot + '/private-collector.mjs'
const sourceReader = (windows: boolean) => sourceRoot + '/private-collector/' + (windows ? 'bitlocker.mjs' : 'git.mjs')
const bitLockerTests = '/app/tests?integration=Windows+BitLocker'

export function collectorSetup(owner: string) {
 const forms = collectorProviders.map(provider => {
  const profile = profiles[provider], windows = provider === windowsProvider
  const intro = windows
   ? 'Enroll an unmanaged Windows PC to track system-drive BitLocker protection. Install the collector on that PC using the command shown after enrollment.'
   : 'Install the fixed-function Node collector on the computer that can read your private repository. Evidence never reaches into your private network or writes to Git.'
  return slab(`<section aria-labelledby="${provider}-review"><h2 id="${provider}-review">${profile.name}</h2>
   <p class="panel-intro">${intro} <a href="${source}">Review the CLI source</a> and its <a href="${sourceReader(windows)}">${windows ? 'BitLocker' : 'Git'} reader</a> before registration.</p>
   ${facts([['Data sent', escape(profile.dataFields)], ['Purpose and custody', 'Compliance observations kept in this installation’s D1 and custody archives. No third-party collector or model receives them.'], ['Costs in USD', '$0 from Evidence. You run the collector on your own computer.'], ['Read permissions', escape(profile.scopes.join('; ')) + '. The receiving token can report only to this connection.'], ['Unsupported', escape(profile.unsupported)], ['Protocol', escape(profile.revision)]])}
   <form method="post" action="/app/collectors"><input type="hidden" name="provider" value="${provider}"><label>${windows ? 'Device' : 'Repository'} label<input name="label" required maxlength="120" placeholder="${windows ? 'Operations laptop' : 'Production service repository'}"></label>
   <label class="check"><input type="checkbox" name="reviewed" value="yes" required> I reviewed the fixed collector, its fields and read-only permissions.</label><button>${windows ? 'Enroll Windows PC' : 'Register reviewed collector'}</button></form></section>`)
 })
 return page('Review and register a read-only collector', forms.join(''), 200, { owner, active: 'connections' })
}

function bitLockerResult(run?: Awaited<ReturnType<typeof runs>>[number]) {
 const enabled = run?.outcome === 'complete' ? JSON.parse(run.coverage_json).protection_enabled : null
 return enabled === true ? 'pass' : enabled === false ? 'fail' : 'unknown'
}

export function privateCollectorPage(c: Connection, history: Awaited<ReturnType<typeof runs>>, owner: string, now: Date, token?: string) {
 const windows = c.provider === windowsProvider
 const profile = profiles[windows ? windowsProvider : gitProvider]
 const shown = token ? `<div class="issued-token" role="status"><strong>Copy this collector token now.</strong><p>Shown once; only its SHA-256 fingerprint is kept. Set it as EVIDENCE_COLLECTOR_TOKEN on the collector computer. Never put it in a command line or archive.</p><code data-secret>${escape(token)}</code></div>` : ''
 const last = history.find(run => run.outcome)
 const stale = !!last && sourceReadStale(last.started_at, 'hourly', now)
 const current = sourceAuthorityGap(c.id, [c]) || stale ? 'unknown' : bitLockerResult(last)
 const encryption = windows ? slab(`<section aria-labelledby="encryption-title"><h2 id="encryption-title">System-drive encryption</h2>
  ${facts([['BitLocker protection', stateChip(current)], ['Last check', last ? when(last.started_at) : 'Never reported']])}
  ${stale ? '<p>The last check is stale. Run the collector again for a current result.</p>' : ''}<p><a href="${bitLockerTests}">Open the BitLocker test and remediation history</a></p></section>`) : ''
 const info = slab(`<section aria-labelledby="private-facts"><h2 id="private-facts">${profile.name}</h2><p><a href="/app/connections/${c.id}">Open registered connection</a></p>${shown}
  ${facts([[windows ? 'Device label' : 'Repository label', escape(c.account)], ['Status', stateChip(c.status)], ['Last successful source read', escape(c.last_success_at ?? 'never')], ['Last attempt', escape(c.last_attempt_at ?? 'never')], ['Problem', escape(c.last_error || '—')], ['Reviewed profile', escape(profile.revision)], ['Authorized by', escape(c.created_name)], ['Data sent', escape(profile.dataFields)], ['Unsupported', escape(profile.unsupported)]])}
  <p>The token is valid only on this installation and connection. Restoring an archive leaves the connection inactive. Reauthorize collection and issue a fresh token to resume reporting.</p>
  <form method="post" action="/app/collectors/${c.id}/rotate"><button class="button-secondary">${c.status === 'active' ? 'Rotate collector token' : 'Reconnect collector'}</button></form>${c.status !== 'revoked' ? `<form method="post" action="/app/connections/${c.id}/revoke"><button class="button-secondary">Revoke collector</button></form>` : ''}</section>`)
 const args = windows ? '--windows-bitlocker' : `--label ${shellQuote(c.account)} --repository /absolute/path/to/repository`
 const install = slab(`<section aria-labelledby="install-collector"><h2 id="install-collector">Install and run</h2>
  <p>Copy <code>scripts/private-collector.mjs</code> and its adjacent <code>private-collector</code> directory to the ${windows ? 'enrolled Windows PC' : 'private computer'}. Set EVIDENCE_COLLECTOR_TOKEN through your service’s private environment.</p>
  <pre>node scripts/private-collector.mjs --origin ${escape(c.api_base)} --connection ${c.id} ${escape(args)}</pre>
  <p>${windows ? 'Run hourly with Windows Task Scheduler under an account that can read BitLocker status in Windows PowerShell.' : 'Run hourly with your local scheduler. In cron, use 0 * * * * with an absolute path to the collector.'} Unreadable checks are unknown, and hourly tests become unknown after 2½ hours without a successful read.</p>
  <p><a href="${source}">Collector source and --help</a> · <a href="${windows ? bitLockerTests : '/app/tests'}">${windows ? 'Open the BitLocker test' : 'Define a test over private.git.repository'}</a></p></section>`)
 const columns = ['Source read', 'Outcome', ...(windows ? ['BitLocker result'] : []), 'Coverage', 'Revision']
 const rows = history.map(r => {
  const coverage = JSON.parse(r.coverage_json || '{}')
  return [when(r.started_at), stateChip(r.outcome ?? 'running') + (r.error_code ? `<br>${escape(r.error_code)}` : ''),
   ...(windows ? [stateChip(bitLockerResult(r))] : []), escape(`${coverage.resources_read ?? 0} of ${coverage.resources_expected ?? 1} ${windows ? 'enrolled devices' : 'registered repositories'} read`), escape(r.connector_revision)]
 })
 return page(c.label, info + encryption + install + slab(`<section aria-labelledby="runs-title"><h2 id="runs-title">Collection runs</h2>${table(columns, rows, 'Private collector runs')}</section>`), 200, { owner, active: 'connections' })
}
