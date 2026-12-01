import { usDate, when } from '../format'
import { facts, table } from '../program/view'
import { slab, stateChip } from '../ui'
import { escape, page } from '../view'
import type { semgrepFinding, semgrepFindings } from './semgrep'

type Finding = Awaited<ReturnType<typeof semgrepFindings>>[number]
const due = (f: Finding) => `${stateChip(f.sla_status)}<br><small>due ${escape(usDate(f.due_date.slice(0, 10)))}</small>`
const location = (f: Finding) => `${escape(f.path)} · line ${f.line}`

export function semgrepSection(list: Finding[]) {
 const rows = list.map(f => [
  `<a href="/app/vulnerabilities/semgrep/${f.id}">${escape(f.rule)}</a><br><small>${location(f)}</small>`,
  escape(f.severity), escape(f.label), stateChip(f.state), due(f), when(f.last_seen),
 ])
 return slab(`<section aria-labelledby="semgrep-title"><h2 id="semgrep-title">Local scanner findings</h2>
  <p class="panel-intro">Run Semgrep Community Edition with local rules. A completed rescan verifies a fix when the original rule checks the file in the same scope and finds no match. <a href="/app/collectors/semgrep">Set up a Semgrep collector</a>.</p>
  ${table(['Finding', 'Severity', 'Repository', 'State', 'SLA', 'Last seen'], rows, 'Local scanner findings') || '<p class="empty-copy">No local scanner findings recorded.</p>'}</section>`)
}

export function semgrepFindingPage({ finding: f, events }: Awaited<ReturnType<typeof semgrepFinding>>, owner: string) {
 const history = table(['Event', 'Scan time', 'Evidence'], events.map(e => [
  stateChip(e.event), when(e.at),
  e.event === 'verified' ? 'Complete same-scope scan ran this rule on the file and found no match.' : `${e.matches} ${e.matches === 1 ? 'match' : 'matches'}, first at line ${e.line} · ${escape(e.severity)}`,
 ]), 'Semgrep finding history')
 return page(f.rule, `<p class="page-intro"><a href="/app/vulnerabilities">All vulnerabilities</a></p>
  ${slab(`<section><h2>Semgrep finding</h2>${facts([
   ['Repository', `<a href="/app/connections/${escape(f.connection_id)}">${escape(f.label)}</a>`], ['File', location(f)], ['State', stateChip(f.state)], ['Severity', escape(f.severity)],
   ['SLA', `${due(f)}<br><small>${f.sla_days} days under the policy in force at first detection</small>`],
   ['First detected', when(f.first_detected)], ['Last seen', when(f.last_seen)], ['Verified fix', f.verified_at ? when(f.verified_at) : '—'],
  ])}</section>`)}${slab(`<section><h2>History</h2>${history}</section>`)}`, 200, { owner, active: 'vulnerabilities' })
}
