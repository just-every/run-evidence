import { slab, stateChip } from '../ui'
import { escape, page } from '../view'
import type { scanProgram } from './scan'
import type { ProgramRow } from './storage'
import { facts, table } from './view'

export function scanPage(program: ProgramRow, result: Awaited<ReturnType<typeof scanProgram>>, owner: string) {
 const { checks, missingProof, untestedControls, controlCount } = result
 const failed = checks.filter(c => c.failed.length)
 const unavailable = checks.filter(c => c.empty || c.unavailable.length)
 const testLink = (c: typeof checks[number]) => `<a href="/app/tests/${c.id}#results-title">${escape(c.name)}</a>`
 const findings = (rows: { resource: string; reason: string }[]) => `<ul>${rows.map(r => `<li>${escape(r.resource)} · ${escape(r.reason)}</li>`).join('')}</ul>`
 const summary = slab(`<section aria-labelledby="scan-totals"><h2 id="scan-totals">Scan totals</h2>${facts([
  ['In-scope controls', String(controlCount)],
  ['Checks run', `<a href="#scan-checks">${checks.length}</a>`],
  ['Failed checks', `<a href="#scan-failed">${failed.length}</a>`],
  ['Checks with unavailable sources', `<a href="#scan-unavailable">${unavailable.length}</a>`],
  ['Missing proof', `<a href="#scan-proof">${missingProof.length}</a>`],
  ['Untested controls', `<a href="#scan-untested">${untestedControls.length}</a>`],
 ])}<p>A check can fail on one resource and have an unavailable result on another.</p></section>`)
 const outcomes = slab(`<section aria-labelledby="scan-checks"><h2 id="scan-checks">Checks run (${checks.length})</h2>${checks.length ? table(['Check', 'Passed resources', 'Failed resources', 'Unavailable resources', 'Not applicable'], checks.map(c => [testLink(c), String(c.passed), String(c.failed.length), String(c.unavailable.length), String(c.notApplicable)])) : '<p>No enabled checks were mapped to the included requirements. Define a check from an untested control below.</p>'}</section>`)
 const failures = slab(`<section aria-labelledby="scan-failed"><h2 id="scan-failed">Failed checks (${failed.length})</h2>${table(['Review check and fix', 'Failed resources'], failed.map(c => [testLink(c), findings(c.failed)]))}</section>`)
 const sources = slab(`<section aria-labelledby="scan-unavailable"><h2 id="scan-unavailable">Checks with unavailable sources (${unavailable.length})</h2>${table(['Check', 'Source gap', 'Next step'], unavailable.map(c => [testLink(c), c.empty ? `No resources available for ${escape(c.resource_type)}.` : findings(c.unavailable), '<a href="/app/connections">Review connections</a>']))}</section>`)
 const proof = slab(`<section aria-labelledby="scan-proof"><h2 id="scan-proof">Missing proof (${missingProof.length})</h2><p>Each row is an evidence requirement without current proof.</p>${table(['Evidence requirement', 'Control', 'Coverage'], missingProof.map(e => [`<a href="/app/requirements/${e.id}">${escape(e.name)}</a>`, escape(e.control), stateChip(e.gap)]))}</section>`)
 const untested = slab(`<section aria-labelledby="scan-untested"><h2 id="scan-untested">Untested controls (${untestedControls.length})</h2><p>These controls had no conclusive observation in this scan.</p>${table(['Review control', 'Testing gap'], untestedControls.map(c => [`<a href="/app/controls/${c.id}#control-evidence">${escape(c.name)}</a>`, c.hasCheck ? 'No check evaluated an applicable resource' : 'No enabled check']))}</section>`)
 return page('First scan results', `<p class="page-intro"><a href="/app/programs/${program.id}">${escape(program.name)}</a></p>${summary}${outcomes}${failures}${sources}${proof}${untested}`, 200, { owner, active: 'programs' })
}
