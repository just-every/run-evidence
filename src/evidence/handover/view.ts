import { page, escape } from '../view'
import { when } from '../format'
import { slab, stateChip } from '../ui'
import { personOptions, table } from '../program/view'
import type { Person } from '../program/people'
import type { Flagged, handoverHistory } from './storage'
// The handover desk: every responsibility of a departed person, its window and
// state, single and bulk reassignment, and the reassignment history.
export async function handoverPage(items: Flagged[], history: Awaited<ReturnType<typeof handoverHistory>>, current: Person[], windowDays: number, person: string, owner: string, isOwner: boolean, reviewOptions: ReadonlyMap<string, Person[]>) {
 const key = (i: Flagged) => `${i.kind}:${i.item_id}:${i.role}`
 const transferable = items.filter(i => isOwner || i.kind !== 'policy-review')
 const rows = items.map(i => {
  const review = i.kind === 'policy-review', label = review ? 'New reviewer' : 'New owner'
  const successors = review ? reviewOptions.get(i.item_id) ?? [] : current
  const form = review && !isOwner ? 'The installation owner can reassign this review.' :
   review && !successors.length ? 'Add an eligible successor in Access.' :
   `<form method="post" action="/app/handover/reassign"><input type="hidden" name="person_id" value="${escape(i.person_id)}"><input type="hidden" name="kind" value="${escape(i.kind)}"><input type="hidden" name="item_id" value="${escape(i.item_id)}"><input type="hidden" name="role" value="${escape(i.role)}"><label>${label}<select name="to_person_id" aria-label="${label} for ${escape(i.label)}" required>${personOptions(successors)}</select></label><label>Reason<input name="reason" required maxlength="500"></label><button class="button-secondary">Reassign</button></form>`
  return [`<a href="${escape(i.link)}">${escape(i.label)}</a><br><small>${review ? 'Policy draft review' : escape(i.kind) + ' · ' + escape(i.role)}</small>`, escape(`${i.person_name} · left ${i.departed_at.slice(0, 10)}`), stateChip(i.state) + `<br><small>Hand over by ${escape(i.deadline)}</small>`, form]
 })
 const list = slab(`<section aria-labelledby="handover-title"><h2 id="handover-title">Waiting for handover</h2><p class="panel-intro">Each responsibility of a person who left stays unowned until it is reassigned. Earlier observations, approvals and decisions keep the person who made them.</p>${table(['Responsibility', 'Departed owner', 'State', 'Reassign'], rows, 'Waiting for handover')}</section>`)
 const departed = [...new Map(transferable.map(i => [i.person_id, i])).values()]
 const bulk = slab(`<section aria-labelledby="bulk-title"><h2 id="bulk-title">Bulk handover</h2>${transferable.some(i => i.kind === 'policy-review') ? '<p>For a policy draft review, choose an active owner, administrator or compliance manager who did not draft it.</p>' : ''}${departed.length ? departed.map(d => `<form method="post" action="/app/people/${escape(d.person_id)}/handover"><fieldset><legend>${escape(d.person_name)}'s responsibilities</legend>${transferable.filter(i => i.person_id === d.person_id).map(i => `<label class="check"><input type="checkbox" name="items[]" value="${escape(key(i))}" checked> ${escape(i.label)} (${escape(i.role)})</label>`).join('')}</fieldset><label>Successor<select name="to_person_id" aria-label="Successor for ${escape(d.person_name)}" required>${personOptions(current)}</select></label><label>Reason<input name="reason" required maxlength="500"></label><button>Hand over selected</button></form>`).join('') : '<p class="empty-copy">No responsibilities available for bulk handover.</p>'}</section>`)
 const settings = slab(`<section aria-labelledby="window-title"><h2 id="window-title">Handover window</h2><p class="panel-intro">Business days a departed person's responsibilities may wait before the compliance owner is escalated.</p><form method="post" action="/app/handover/settings"><label>Handover window (business days)<input name="window_days" inputmode="numeric" required value="${windowDays}"></label><button class="button-secondary">Save window</button></form></section>`)
 const past = slab(`<section aria-labelledby="handover-history"><h2 id="handover-history">Handover history</h2>${table(['Responsibility', 'From', 'To', 'Reason', 'By', 'At'], history.map(h => [escape(`${h.label} (${h.kind} ${h.role})`), escape(h.from_name), escape(h.to_name), escape(h.reason) + (h.bulk ? ' <small>(bulk)</small>' : ''), escape(h.actor_name), when(h.at)]), 'Handover history')}</section>`)
 return page('Handover', `<p class="page-intro">${person ? '<a href="/app/handover">All departures</a> · ' : ''}Responsibilities of people who left. The window counts business days in the business timezone.</p>${list}<div class="app-columns">${bulk}${settings}</div>${past}`, 200, { owner, active: 'people' })
}
