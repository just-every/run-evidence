import type { Bindings } from '../../../auth.server'
import { options } from '../../program/view'
import { escape, page } from '../../view'
import { slab } from '../../ui'
import { accessPopulations, currentRequestOwners, sampleLimit, samplingDefaults } from './access-sampling'
import { rows, type Engagement } from './storage'
import { settingsFor } from './sharing'

export async function engagementIndex(env: Bindings, owner: string) {
 const engagements = await rows<Engagement>(env, 'SELECT * FROM audit_engagements ORDER BY created_at DESC,id')
 const links = engagements.map(e => `<li><a href="/app/audit-engagements/${escape(e.id)}/preview">${escape(e.name)}</a> · ${escape(e.period_from)} through ${escape(e.period_to)}${e.closed_at ? ' · Closed' : ''}</li>`).join('')
 return page('Audit engagements', slab(links ? `<ul>${links}</ul>` : '<p>No audit engagements yet.</p>'), 200, { owner, active: 'folders' })
}

export async function accessSamplingSettings(env: Bindings, e: Engagement, owner: string) {
 const base = '/app/audit-engagements/' + e.id
 const defaults = await samplingDefaults(env, e)
 const restricted = (await settingsFor(env, e)).detail_level === 'Restricted'
 const controls = await rows<{ id: string; name: string }>(env, 'SELECT c.id,c.name FROM audit_scope s JOIN controls c ON c.id=s.control_id WHERE s.engagement_id=? ORDER BY c.name,c.id', e.id)
 const people = await currentRequestOwners(env)
 const form = e.closed_at ? '<p>This engagement is closed.</p>' : restricted ? '<p>Access-review sampling requires Full detail for evidence requests.</p>' :
  `<form method="post" action="${base}/access-review-sampling">
   <label>Access-review control<select name="control_id" required><option value="">Choose a scoped control</option>${controls.map(c => `<option value="${escape(c.id)}"${c.id === defaults?.control_id ? ' selected' : ''}>${escape(c.name)}</option>`).join('')}</select></label>
   <label>Request owner<select name="owner_person_id" required><option value="">Choose a person</option>${options(people.map(p => [p.id, p.name]), defaults?.owner_person_id)}</select></label>
   <label>Request due date<input type="date" name="due_date" required value="${escape(defaults?.due_date ?? '')}"></label>
   <label>Reason<input name="reason" maxlength="1000" required></label>
   <button>${defaults ? 'Save request defaults' : 'Enable access-review sampling'}</button>
  </form>`
 return page('Access-review sampling', slab(`<section><h2>${escape(e.name)}</h2><p>Allow this engagement’s auditors to read completed review summaries for its UTC period and open requests with these defaults.</p>${form}<p><a href="${base}/preview">View engagement evidence</a></p></section>`), 200, { owner, active: 'folders' })
}

export function accessSamplingPanel(populations: Awaited<ReturnType<typeof accessPopulations>>, base: string, preview: boolean, enabled: boolean) {
 if (!enabled) return ''
 const generate = preview ? '' : `<form method="post" action="${base}/access-review-populations"><button>Generate access-review population</button></form>`
 const snapshots = populations.map(p => {
  const requests = new Map(p.selection?.requests.map(request => [request.review_id, request]))
  const samplePath = base + '/access-review-populations/' + p.id + '/sample'
  const form = preview || p.completeness === 'incomplete' || p.selection ? '' :
   `<form method="post" action="${samplePath}"><label>Sample seed<input name="seed" maxlength="200" required></label>
    <label>Sample size<input type="number" name="sample_size" required min="1" max="${Math.min(sampleLimit, p.record_count)}"></label>
    <button>Open evidence requests for sample</button></form>`
  const records = p.records.map(r => {
   const request = requests.get(r.id)
   return `<li>${escape(r.name)} · completed ${escape(r.completed_at)}${request ? ` · <a href="${base}/requests/${escape(request.request_id)}">Evidence request ${request.position}</a>` : ''}</li>`
  }).join('')
  return `<article><h3>Population retrieved ${escape(p.retrieved_at)}</h3>
   <p>${p.record_count} completed reviews · ${escape(p.completeness)} · ${escape(p.source)}</p>
   <p><a href="${base}/access-review-populations/${escape(p.id)}/export.csv">Download population CSV</a></p>
   ${p.gaps.map(gap => `<p>${escape(gap)}</p>`).join('')}
   ${records ? `<ul>${records}</ul>` : ''}
   ${p.selection ? `<p>Recorded seed <strong>${escape(p.selection.seed)}</strong> · ${p.selection.sample_size} evidence requests</p>` : form}</article>`
 }).join('')
 return slab(`<section><h2>Access-review sampling</h2>${generate}${snapshots}</section>`)
}
