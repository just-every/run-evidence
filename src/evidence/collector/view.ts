import { page, escape } from '../view'
import { slab, stateChip } from '../ui'
import { facts, table } from '../program/view'
import { when } from '../format'
import type { Connection, runs } from '../connect/storage'
import { collectorProfile, gitProfile, linuxProfile } from './profile'
const shellQuote = (v: string) => "'" + v.replaceAll("'", "'\"'\"'") + "'"
const source = 'https://github.com/just-every/run-evidence/blob/main/scripts/private-collector.mjs'
const reader = (script: string) => 'https://github.com/just-every/run-evidence/blob/main/scripts/private-collector/' + script

export function collectorSetup(owner: string, profile = gitProfile) {
 const linux = profile === linuxProfile
 const form = slab(`<section aria-labelledby="review-${profile.provider}"><h2 id="review-${profile.provider}">${linux ? 'Enroll a Linux laptop' : 'Review and register a read-only collector'}</h2>
<p class="panel-intro">${linux ? 'Install the collector on the laptop. It reads whether the mounted Linux root volume is encrypted and sends a result to this proof desk every hour when scheduled.' : 'Install the collector on the computer that can read your private repository.'} <a href="${source}">Review the CLI source</a> and its <a href="${reader(profile.script)}">read-only probe</a>.</p>
${facts([['Data sent', escape(profile.dataFields)], ['Purpose and custody', 'Compliance observations kept in this installation and its custody archives.'], ['Costs in USD', '$0 from Evidence. Your own hosting costs remain yours.'], ['Read permissions', 'The collector reads one local source. Its receiving token can report to this connection only.'], ['Coverage', escape(profile.unsupported)], ['Protocol', escape(profile.revision)]])}
<form method="post" action="/app/collectors"><input type="hidden" name="profile" value="${profile.provider}"><label>${profile.subject} label<input name="label" required maxlength="120" placeholder="${profile.example}"></label><label class="check"><input type="checkbox" name="reviewed" value="yes" required> I reviewed the fixed collector, its fields and read-only permissions.</label><button>${linux ? 'Enroll reviewed laptop' : 'Register reviewed collector'}</button></form></section>`)
 return page(profile.title, form, 200, { owner, active: 'connections' })
}

export function privateCollectorPage(c: Connection, history: Awaited<ReturnType<typeof runs>>, owner: string, token?: string) {
 const profile = collectorProfile(c.provider)!
 const linux = profile === linuxProfile
 const shown = token ? `<div class="issued-token" role="status"><strong>Copy this collector token now.</strong><p>Shown once. Set it as EVIDENCE_COLLECTOR_TOKEN through the collector service’s private environment.</p><code data-secret>${escape(token)}</code></div>` : ''
 const status = linux ? '<a href="/app/tests?integration=Linux+laptop+collector">View hourly laptop encryption results</a>' : '<a href="/app/tests">Define a test over private.git.repository</a>'
 const details = slab(`<section aria-labelledby="private-facts"><h2 id="private-facts">${profile.title}</h2><p><a href="/app/connections/${c.id}">Open registered connection</a> · ${status}</p>${shown}
${facts([[`${profile.subject} label`, escape(c.account)], ['Status', stateChip(c.status)], ['Last successful source read', escape(c.last_success_at ?? 'never')], ['Last attempt', escape(c.last_attempt_at ?? 'never')], ['Problem', escape(c.last_error || '—')], ['Reviewed profile', escape(profile.revision)], ['Authorized by', escape(c.created_name)], ['Data sent', escape(profile.dataFields)], ['Coverage', escape(profile.unsupported)]])}
<p>The token is valid only on this installation and connection. Rotate lost tokens. After restoring an archive, issue a fresh token and reauthorize collection before running the collector.</p>
<form method="post" action="/app/collectors/${c.id}/rotate"><button class="button-secondary">${c.status === 'active' ? 'Rotate collector token' : 'Reconnect collector'}</button></form>${c.status !== 'revoked' ? `<form method="post" action="/app/connections/${c.id}/revoke"><button class="button-secondary">Revoke collector</button></form>` : ''}</section>`)
 const install = slab(`<section aria-labelledby="install-collector"><h2 id="install-collector">Install and run</h2><p>Copy <code>scripts/private-collector.mjs</code> and its adjacent <code>private-collector/</code> directory to the ${linux ? 'laptop with Node.js 22+, findmnt and lsblk' : 'computer with Node.js 22+ and Git'}. Set EVIDENCE_COLLECTOR_TOKEN through your service’s private environment.</p>
${c.status === 'active' ? `<pre>node scripts/private-collector.mjs --origin ${escape(c.api_base)} --connection ${c.id} --label ${escape(shellQuote(c.account))} ${profile.flags}</pre>` : '<p>Reconnect the collector to get the installation command.</p>'}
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
