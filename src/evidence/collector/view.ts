import { semgrepFields, semgrepRevision } from '../vuln/semgrep-profile'
import { page, escape } from '../view'
import { slab, stateChip } from '../ui'
import { facts, table } from '../program/view'
import { when } from '../format'
import type { Connection, runs } from '../connect/storage'
import { collectionPeriodActions } from '../connect/report'
import { collectorProfile, gitProfile, linuxProfile } from './profile'
import { dataFields, revision, sdkRevision, unsupported } from './profile'
const shellQuote = (v: string) => "'" + v.replaceAll("'", "'\"'\"'") + "'"
const source = 'https://github.com/just-every/run-evidence/blob/main/scripts/private-collector.mjs'
export function collectorSetup(owner: string) {
 return page('Private Git collector', slab(`<section aria-labelledby="collector-review"><h2 id="collector-review">Review and register a read-only collector</h2><p class="panel-intro">Install the fixed-function Node collector on the computer that can read your private repository. Evidence never reaches into your private network or writes to Git. <a href="${source}">Review the CLI source</a> and its <a href="https://github.com/just-every/run-evidence/tree/main/scripts/private-collector">Git and manifest readers</a> before registration.</p>${facts([['Data sent', escape(dataFields)], ['Purpose and custody', 'Compliance observations kept in this installation’s D1 and custody archives. No third-party collector or model receives them.'], ['Costs in USD', '$0 from Evidence. Local Git has no provider fee; your own hosting costs remain yours.'], ['Read permissions', 'Read one locally selected repository. The receiving token can report this connection only; it cannot read Evidence, approve, share or write to Git.'], ['Unsupported', escape(unsupported)]])}<form method="post" action="/app/collectors"><label>Repository label<input name="label" required maxlength="120" placeholder="Production service repository"></label><label class="check"><input type="checkbox" name="scan_ai_sdks" value="yes"> Discover AI SDKs in the committed root package.json</label><label class="check"><input type="checkbox" name="reviewed" value="yes" required> I reviewed the fixed collector, its fields and read-only permissions.</label><button>Register reviewed collector</button></form></section>`), 200, { owner, active: 'connections' })
}
export function semgrepSetup(owner: string) {
 return page('Private Semgrep collector', slab(`<section aria-labelledby="semgrep-review"><h2 id="semgrep-review">Review and register a local scanner</h2>
  <p class="panel-intro">Install Semgrep Community Edition on the computer with access to the checkout. Review the <a href="${source}">collector CLI</a> and the <a href="https://github.com/just-every/run-evidence/blob/main/scripts/private-collector/semgrep.mjs">Semgrep runner</a>.</p>
  ${facts([['Data sent', escape(semgrepFields)], ['Purpose and custody', 'Finding and retest history stays in this installation and its private custody archives.'], ['Costs in USD', '$0 from Evidence and Semgrep Community Edition. You provide the computer and hosting.'], ['Permissions', 'Read one local checkout with one local YAML rules file. The receiving token can only report scans for this connection.']])}
  <form method="post" action="/app/collectors"><input type="hidden" name="profile" value="semgrep"><label>Repository label<input name="label" required maxlength="120"></label><label class="check"><input type="checkbox" name="reviewed" value="yes" required> I reviewed the collector, its fields and read-only permissions.</label><button>Register reviewed collector</button></form></section>`), 200, { owner, active: 'connections' })
}

export function privateCollectorPage(c: Connection, history: Awaited<ReturnType<typeof runs>>, owner: string, origin: string, token?: string) {
 if (c.provider === linuxProfile.provider) return linuxCollectorPage(c,history,owner,origin,token)
 const scanning = JSON.parse(c.config_json).revision === sdkRevision
 const shown = token ? `<div class="issued-token" role="status"><strong>Copy this collector token now.</strong><p>Shown once; only its SHA-256 fingerprint is kept. Set it as EVIDENCE_COLLECTOR_TOKEN on the collector computer. Never put it in a command line or archive.</p><code data-secret>${escape(token)}</code></div>` : ''
 if (JSON.parse(c.config_json).revision === semgrepRevision) {
  const setup = slab(`<section><h2>Private Semgrep collector</h2><p><a href="/app/connections/${c.id}">Open registered connection</a> · <a href="/app/vulnerabilities#semgrep-title">Local scanner findings</a></p>${collectionPeriodActions(c.id)}${shown}
   ${facts([['Repository label', escape(c.account)], ['Status', stateChip(c.status)], ['Last successful scan', escape(c.last_success_at ?? 'never')], ['Last attempt', escape(c.last_attempt_at ?? 'never')], ['Problem', escape(c.last_error || '—')], ['Data sent', escape(semgrepFields)]])}
   <form method="post" action="/app/collectors/${c.id}/rotate"><button class="button-secondary">${c.status === 'active' ? 'Rotate collector token' : 'Reconnect collector'}</button></form>
   ${c.status !== 'revoked' ? `<form method="post" action="/app/connections/${c.id}/revoke"><button class="button-secondary">Revoke collector</button></form>` : ''}</section>`)
  const install = slab(`<section><h2>Install and run</h2><p>On the private computer, install Node.js 22+ and Semgrep Community Edition. Set EVIDENCE_COLLECTOR_TOKEN in your private environment and run from the Evidence source checkout.</p>
   <pre>node scripts/private-collector.mjs --origin ${escape(origin)} --connection ${c.id} --label ${escape(shellQuote(c.account))} --repository /absolute/path/to/checkout --rules /absolute/path/to/rules.yml</pre>
   <p>Run the same command after a fix. A finding stays open until the original rule checks its file again. Register a new connection for a different checkout or rules file. After restoring a custody archive, reconnect here and reauthorize collections in Evidence archive.</p></section>`)
  const rows = history.map(r => {
   const coverage = JSON.parse(r.coverage_json)
   return [when(r.started_at), stateChip(r.outcome ?? 'running'), r.outcome === 'complete' ? `${coverage.files_scanned} files scanned · ${coverage.findings} findings` : 'Scan incomplete']
  })
  return page(c.label, setup + install + slab(`<section id="runs-title"><h2>Scan history</h2>${table(['Scan started', 'Outcome', 'Coverage'], rows, 'Semgrep scan history') || '<p class="empty-copy">No scans recorded.</p>'}</section>`), 200, { owner, active: 'connections' })
 }
 return page(c.label, `${slab(`<section aria-labelledby="private-facts"><h2 id="private-facts">Private Git collector</h2><p><a href="/app/connections/${c.id}">Open registered connection</a></p>${collectionPeriodActions(c.id)}${shown}${facts([['Repository label', escape(c.account)], ['Status', stateChip(c.status)], ['Last successful source read', escape(c.last_success_at ?? 'never')], ['Last attempt', escape(c.last_attempt_at ?? 'never')], ['Problem', escape(c.last_error || '—')], ['Reviewed profile', escape(scanning ? sdkRevision : revision)], ['Authorized by', escape(c.created_name)], ['Data sent', escape(dataFields)], ['Unsupported', escape(unsupported)]])}<p>The token is valid only on this installation and connection. Lost tokens must be rotated. Restoring an archive leaves this connection inactive until you issue a fresh token here. Restoration never runs this collector or revives its credential.</p><form method="post" action="/app/collectors/${c.id}/rotate"><button class="button-secondary">${c.status === 'active' ? 'Rotate collector token' : 'Reconnect collector'}</button></form>${c.status !== 'revoked' ? `<form method="post" action="/app/connections/${c.id}/revoke"><button class="button-secondary">Revoke collector</button></form>` : ''}</section>`)}${slab(`<section aria-labelledby="install-collector"><h2 id="install-collector">Install and run</h2><p>Clone the public Evidence source on the private computer, review <code>scripts/private-collector.mjs</code> and <code>scripts/private-collector/git.mjs</code>, and set EVIDENCE_COLLECTOR_TOKEN through your service’s private environment. The repository path stays on that computer.</p><pre>node scripts/private-collector.mjs --origin ${escape(origin)} --connection ${c.id} --label ${escape(shellQuote(c.account))} --repository /absolute/path/to/repository${scanning ? ' --scan-ai-sdks' : ''}</pre>${scanning ? '<p>Open <a href="/app/inventory#inv-ai-sdks">AI SDK discoveries in Inventory</a> to review package names, manifest paths and commits.</p>' : ''}<p>Run hourly with your local scheduler, even when this browser is closed. For example, in a service with the token already set, use <code>0 * * * *</code> followed by that command with absolute paths. Unreadable repository paths create failed runs and unknown results. Hourly tests become stale after 2½ hours without a successful read; old passes are never refreshed by a failure.</p><p><a href="${source}">Collector source and --help</a> · <a href="/app/tests">Define a test over private.git.repository</a></p></section>`)}${slab(`<section aria-labelledby="runs-title"><h2 id="runs-title">Collection runs</h2>${table(['Source read', 'Outcome', 'Coverage', 'Revision'], history.map(r => { const coverage = JSON.parse(r.coverage_json || '{}'); return [when(r.started_at), stateChip(r.outcome ?? 'running') + (r.error_code ? `<br>${escape(r.error_code)}` : ''), escape(`${coverage.resources_read ?? 0} of ${coverage.resources_expected ?? 1} registered repositories read`) + sdkCoverage(coverage.ai_sdk_scan), escape(r.connector_revision)] }), 'Private collector runs')}</section>`)}`, 200, { owner, active: 'connections' })
}

function sdkCoverage(scan: { count: number | null } | undefined) {
 if (!scan) return ''
 return '<br>' + (scan.count === null ? 'AI SDK coverage incomplete' : escape(`${scan.count} AI SDKs found`))
}

const reader = (script: string) => 'https://github.com/just-every/run-evidence/blob/main/scripts/private-collector/' + script

export function linuxCollectorSetup(owner: string, profile = gitProfile) {
 const linux = profile === linuxProfile
 const form = slab(`<section aria-labelledby="review-${profile.provider}"><h2 id="review-${profile.provider}">${linux ? 'Enroll a Linux laptop' : 'Review and register a read-only collector'}</h2>
<p class="panel-intro">${linux ? 'Install the collector on the laptop. It reads whether the mounted Linux root volume is encrypted and sends a result to this proof desk every hour when scheduled.' : 'Install the collector on the computer that can read your private repository.'} <a href="${source}">Review the CLI source</a> and its <a href="${reader(profile.script)}">read-only probe</a>.</p>
${facts([['Data sent', escape(profile.dataFields)], ['Purpose and custody', 'Compliance observations kept in this installation and its custody archives.'], ['Costs in USD', '$0 from Evidence. Your own hosting costs remain yours.'], ['Read permissions', 'The collector reads one local source. Its receiving token can report to this connection only.'], ['Coverage', escape(profile.unsupported)], ['Protocol', escape(profile.revision)]])}
<form method="post" action="/app/collectors"><input type="hidden" name="profile" value="${profile.provider}"><label>${profile.subject} label<input name="label" required maxlength="120" placeholder="${profile.example}"></label><label class="check"><input type="checkbox" name="reviewed" value="yes" required> I reviewed the fixed collector, its fields and read-only permissions.</label><button>${linux ? 'Enroll reviewed laptop' : 'Register reviewed collector'}</button></form></section>`)
 return page(profile.title, form, 200, { owner, active: 'connections' })
}

function linuxCollectorPage(c: Connection, history: Awaited<ReturnType<typeof runs>>, owner: string, origin: string, token?: string) {
 const profile = collectorProfile(c.provider)!
 const linux = profile === linuxProfile
 const shown = token ? `<div class="issued-token" role="status"><strong>Copy this collector token now.</strong><p>Shown once. Set it as EVIDENCE_COLLECTOR_TOKEN through the collector service’s private environment.</p><code data-secret>${escape(token)}</code></div>` : ''
 const status = linux ? '<a href="/app/tests?integration=Linux+laptop+collector">View hourly laptop encryption results</a>' : '<a href="/app/tests">Define a test over private.git.repository</a>'
 const details = slab(`<section aria-labelledby="private-facts"><h2 id="private-facts">${profile.title}</h2><p><a href="/app/connections/${c.id}">Open registered connection</a> · ${status}</p>${shown}
${facts([[`${profile.subject} label`, escape(c.account)], ['Status', stateChip(c.status)], ['Last successful source read', escape(c.last_success_at ?? 'never')], ['Last attempt', escape(c.last_attempt_at ?? 'never')], ['Problem', escape(c.last_error || '—')], ['Reviewed profile', escape(profile.revision)], ['Authorized by', escape(c.created_name)], ['Data sent', escape(profile.dataFields)], ['Coverage', escape(profile.unsupported)]])}
<p>The token is valid only on this installation and connection. Rotate lost tokens. After restoring an archive, issue a fresh token and reauthorize collection before running the collector.</p>
<form method="post" action="/app/collectors/${c.id}/rotate"><button class="button-secondary">${c.status === 'active' ? 'Rotate collector token' : 'Reconnect collector'}</button></form>${c.status !== 'revoked' ? `<form method="post" action="/app/connections/${c.id}/revoke"><button class="button-secondary">Revoke collector</button></form>` : ''}</section>`)
 const install = slab(`<section aria-labelledby="install-collector"><h2 id="install-collector">Install and run</h2><p>Copy <code>scripts/private-collector.mjs</code> and its adjacent <code>private-collector/</code> directory to the ${linux ? 'laptop with Node.js 22+, findmnt and lsblk' : 'computer with Node.js 22+ and Git'}. Set EVIDENCE_COLLECTOR_TOKEN through your service’s private environment.</p>
${c.status === 'active' ? `<pre>node scripts/private-collector.mjs --origin ${escape(origin)} --connection ${c.id} --label ${escape(shellQuote(c.account))} ${profile.flags}</pre>` : '<p>Reconnect the collector to get the installation command.</p>'}
<p>Run hourly with your local scheduler, even when this browser is closed. In a service with the token already set, use <code>0 * * * *</code> followed by that command with absolute paths. Unreadable sources create failed runs and unknown test results. Hourly tests become unknown after 2½ hours without a successful read.</p>
<p><a href="${source}">Collector source and --help</a> · ${status}</p></section>`)
 const rows = history.map(r => {
  const coverage = JSON.parse(r.coverage_json || '{}')
  const read = `${coverage.resources_read ?? 0} of ${coverage.resources_expected ?? 1} registered ${profile.plural} read`
  const encryption = coverage.root_volume_encrypted === true ? 'Encrypted' : coverage.root_volume_encrypted === false ? 'Unencrypted' : 'Unknown'
  return [when(r.started_at), stateChip(r.outcome ?? 'running') + (r.error_code ? `<br>${escape(r.error_code)}` : ''), escape(read), ...(linux ? [escape(encryption)] : []), escape(r.connector_revision)]
 })
 const runsSlab = slab(`<section aria-labelledby="runs-title"><h2 id="runs-title">Collection runs</h2>${table(['Source read', 'Outcome', 'Coverage', ...(linux ? ['Root-volume encryption'] : []), 'Revision'], rows, 'Private collector runs')}</section>`)
 return page(c.label, details + install + runsSlab, 200, { owner, active: 'connections' })
}
