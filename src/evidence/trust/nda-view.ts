import { when } from '../format'
import { escape, slab } from '../ui'
import { page } from '../view'
import type { NdaVersion } from './nda'

export function ownerNdaPage(versions: NdaVersion[], owner: string) {
 const current = versions.find(version => version.approved_at)
 const draft = slab(`<section><h2>Draft a new NDA version</h2><form method="post" action="/app/trust/nda"><label>Agreement text<textarea name="body" rows="12" required maxlength="10000"></textarea></label><button>Save NDA draft</button></form></section>`)
 const history = versions.map((version, index) => slab(`<section><h2>Version ${version.version}${version === current ? ' · Current' : ''}</h2><p>${version.approved_at ? 'Approved by ' + escape(version.approved_name) + ' · ' + when(version.approved_at) : 'Drafted by ' + escape(version.drafted_name) + ' · ' + when(version.drafted_at)}</p><p>${escape(version.body).replace(/\n/g, '<br>')}</p>${!index && !version.approved_at ? `<form method="post" action="/app/trust/nda/${version.version}/approve"><label>Approval reason<textarea name="reason" required maxlength="1000"></textarea></label><button>Approve this version</button></form>` : ''}</section>`)).join('')
 return page('Report NDA', `<p><a href="/app/trust/reports">Restricted reports</a> · <a href="/api/trust/nda/acceptances/export">Export NDA acceptances</a></p>${draft}${history}`, 200, { owner, active: 'folders' })
}
