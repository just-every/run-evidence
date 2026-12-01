import { usInstant } from '../format'
import { options, table } from '../program/view'
import { slab } from '../ui'
import { escape, page } from '../view'
import type { issueChoices, issueSources, safeSource, securityIssueReport } from './security-issues'

type SafeSource = ReturnType<typeof safeSource>
type Choices = Awaited<ReturnType<typeof issueChoices>>
const path = '/app/security-issues'

export function issueSourcesPage(sources: Awaited<ReturnType<typeof issueSources>>, owner: string) {
 const connections = slab(`<section aria-labelledby="vector-sources"><h2 id="vector-sources">Vector sources</h2>${table(
  ['Workspace', 'Project', 'Label', 'Connection'], sources.map(s => [
   `<a href="${path}/${encodeURIComponent(s.id)}">${escape(s.workspace_name)}</a>`, escape(s.project_name ?? '—'), escape(s.label_name ?? '—'), s.connected ? 'Connected' : 'Disconnected',
  ]), 'Vector sources',
 )}</section>`)
 const connect = slab(`<section aria-labelledby="connect-vector"><h2 id="connect-vector">Connect self-hosted Vector</h2>
  <p class="panel-intro">In Vector Settings → Integrations → API tokens, create a token with <code>issues:read</code> and <code>metadata:read</code> only. Connecting the same workspace replaces its token.</p>
  <form method="post" action="${path}" autocomplete="off">
  <label>Vector address<input name="api_base" type="url" required maxlength="300" placeholder="https://vector.example.com"></label>
  <label>Vector read token<input name="token" type="password" required maxlength="2000"></label>
  <button>Connect Vector</button></form></section>`)
 return page('Security issues', `${connections}${connect}`, 200, { owner, active: 'remediation' })
}

export function securityIssuesPage(source: SafeSource, rows: Awaited<ReturnType<typeof securityIssueReport>>['issues'], choices: Choices, readError: string | null, owner: string) {
 const sourcePath = `${path}/${encodeURIComponent(source.id)}`
 const selector = choices ? `<form method="post" action="${sourcePath}/read">
  <label>Project<select name="project_id" required><option value="">Choose a project</option>${options(choices.projects.map(p => [p.id, p.name]), source.project_id ?? '')}</select></label>
  <label>Label<select name="label_id" required><option value="">Choose a label</option>${options(choices.labels.map(l => [l.id, l.name]), source.label_id ?? '')}</select></label>
  <button>Read matching issues</button></form>` : ''
 const controls = slab(`<section aria-labelledby="issue-selector"><h2 id="issue-selector">${escape(source.workspace_name)}</h2>
  <p><a href="${path}">Vector sources and connection settings</a></p>
  ${readError ? `<p role="alert">${escape(readError)}</p>` : ''}
  ${!source.connected ? '<p>Source disconnected. Reconnect to refresh the saved results.</p>' : selector}
  ${source.connected ? `<form method="post" action="${sourcePath}/disconnect"><button class="button-secondary">Disconnect source</button></form>` : ''}
  </section>`)
 const result = source.read_at ? `<p class="panel-intro">${escape(source.project_name)} · ${escape(source.label_name)} · ${rows.length} matching issues<br>
  Source observed at ${escape(usInstant(source.read_at))}. Completed issues show their resolution in Vector.</p>` : '<p>Choose a Vector project and label to read issues.</p>'
 const report = slab(`<section aria-labelledby="issue-results"><h2 id="issue-results">Security issue SLA</h2>${result}${table(
  ['Issue', 'Vector status', 'SLA', 'Due', 'Policy revision', 'History'],
  rows.map(i => [
   `<a href="${escape(i.source_url)}" rel="noreferrer">${escape(i.identifier)}</a><br>${escape(i.title)}`,
   escape(i.resolved_at ? 'Resolved in tracker' : i.status), escape(i.sla_status),
   escape(usInstant(i.due_at)), escape(`${i.severity}, ${i.sla_days} days · ${i.sla_policy_id ?? 'Default policy'}`),
   i.history.map(e => e.kind === 'priority changed'
    ? `Priority changed from ${escape(e.from)} to ${escape(e.to)} · ${escape(usInstant(e.at))}<br>Due date changed from ${escape(usInstant(e.previous_due_at))} to ${escape(usInstant(e.due_at))}`
    : `${escape(e.kind)} · ${escape(usInstant(e.at))}`).join('<br>') || '—',
  ]), 'Security issue SLA',
 )}</section>`)
 return page('Security issues', `${controls}${report}`, 200, { owner, active: 'remediation' })
}
