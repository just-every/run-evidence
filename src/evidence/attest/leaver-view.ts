import { when } from '../format'
import { table } from '../program/view'
import { slab, stateChip } from '../ui'
import { escape } from '../view'
import type { leaverChecklist } from './leaver-access'

type Checklist = Awaited<ReturnType<typeof leaverChecklist>>
const proofLabel = {
 'matched-at-departure': 'Matched at departure',
 'still-listed': 'Account still listed without an inactive status',
 inactive: 'Account listed as inactive',
 removed: 'Account absent from the list',
}
function proofLink(proof: Checklist['items'][number]['proof']) {
 return `<a href="/app/populations/${escape(proof.id)}">${escape(proof.filename)}</a> · ${proofLabel[proof.result]}<br><small>Manual · true as of ${when(proof.as_of)} · uploaded ${when(proof.uploaded_at)} by ${escape(proof.uploaded_name)}</small>`
}
export function leaverChecklistView(checklist: Checklist) {
 const items = checklist.items.map(item => [
  `${escape(item.account)}<br><small>${escape(item.account_key)}</small>`,
  escape(item.app), escape(item.owner), when(item.due_date), stateChip(item.state === 'closed' ? 'complete' : 'open'),
  proofLink(item.proof) + (item.history.length > 1 ? `<details><summary>List history</summary><ul>${item.history.slice(1).map(proof => `<li>${proofLink(proof)}</li>`).join('')}</ul></details>` : ''),
 ])
 const content = items.length
  ? `<p class="panel-intro"><a href="/app/populations">Upload an updated account list</a> using the app name shown here as the source system.</p>${table(['Account', 'App', 'Owner', 'Due', 'Status', 'List evidence'], items, 'Leaver access checklist')}`
  : '<p>No matched app accounts were recorded for this departure.</p>'
 return `<p class="page-intro"><a href="/app/people">People</a> · Departure recorded ${when(checklist.person.departed_at)}</p>${slab(`<section aria-labelledby="leaver-checklist"><h2 id="leaver-checklist">${escape(checklist.person.name)}</h2>${content}</section>`)}`
}
