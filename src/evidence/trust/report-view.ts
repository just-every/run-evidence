import { when } from '../format'
import { table } from '../program/view'
import { reviewFrame } from '../review/frame'
import { escape, slab } from '../ui'
import { page } from '../view'
import type { ownerReports } from './reports'

export function ownerReportsPage(data: Awaited<ReturnType<typeof ownerReports>>, owner: string, now: Date) {
 const publish = slab(`<section><h2>Publish a restricted report</h2><p>Choose a standard evidence upload that contains only material approved for prospective customers. Approve the NDA and enable the public trust center so visitors can request access.</p><form method="post" action="/app/trust/reports"><label>Public report title<input name="title" required maxlength="200"></label><label>Report upload<select name="receipt_id" required><option value="">Choose an upload</option>${data.uploads.map(r=>`<option value="${r.id}">${escape(r.filename)} · ${when(r.added_at)}</option>`).join('')}</select></label><button>Publish for access requests</button></form></section>`)
 const reports = slab(`<section><h2>Reports</h2>${table(['Report','Status',''], data.reports.map(r=>[escape(r.title),r.withdrawn_at?'Withdrawn':'Published',r.withdrawn_at?'':`<form method="post" action="/app/trust/reports/${r.id}/withdraw"><button class="button-secondary">Withdraw</button></form>`]),'Restricted reports')}</section>`)
 const requests = slab(`<section><h2>Access requests</h2>${table(['Report','Requester','Requested','Status',''], data.requests.map(r=>{
  const base = '/app/trust/report-requests/' + r.id
  const closed = r.revoked_at || !r.report_available || (r.expires_at && r.expires_at <= now.toISOString())
  const approve = `<form method="post" action="${base}/approve"><label class="check"><input type="checkbox" name="email_verified" value="yes" required> I verified the requester’s work email</label><label>Expires (UTC)<input type="date" name="expires_at" required></label><label>Approval reason<textarea name="reason" required maxlength="1000"></textarea></label><button>Approve and issue link</button></form>`
  const close = `<form method="post" action="${base}/revoke"><button class="button-secondary">${r.approved_at?'Revoke access':'Close request'}</button></form>`
  return [escape(r.title),`${escape(r.name)}<br>${escape(r.email)}<br>${escape(r.company)}`,when(r.requested_at),closed?'Closed':r.approved_at?'Approved · '+when(r.expires_at):'Pending',closed?'':(r.approved_at?'':approve)+close]
 }),'Report access requests')}</section>`)
 return page('Restricted reports', `<p><a href="/app/trust">Trust updates</a> · <a href="/app/trust/nda">Manage report NDA</a> · <a href="/api/trust/nda/acceptances/export">Export NDA acceptances</a></p>${publish}${reports}${requests}`, 200, { owner, active: 'folders' })
}

export const reportRequestPage = (report: {id:string;title:string}) =>
 reviewFrame('Request report access', `<h1>Request report access</h1><p>${escape(report.title)}</p><form method="post" action="/trust/reports/${report.id}"><label>Full name<input name="name" autocomplete="name" maxlength="200" required></label><label>Work email<input type="email" name="email" autocomplete="email" maxlength="254" required></label><label>Company<input name="company" autocomplete="organization" maxlength="200" required></label><button>Request access</button></form><p><a href="/trust">Trust center</a></p>`)

export function reportAccessPage(base: string, report: {title:string;version:number;body:string;accepted_at:string|null}) {
 const terms = `<section class="panel"><h2>NDA version ${report.version}</h2><p>${escape(report.body).replace(/\n/g, '<br>')}</p></section>`
 const action = report.accepted_at ? `<p>Accepted ${when(report.accepted_at)}</p><p><a href="${base}/download">Download report</a></p>` :
  `<form method="post" action="${base}/accept"><input type="hidden" name="version" value="${report.version}"><label class="check"><input type="checkbox" name="assent" value="yes" required> I agree to NDA version ${report.version}</label><p>Your name, email, company, IP address and acceptance time are recorded with this version.</p><button>Accept NDA</button></form>`
 return reviewFrame(report.title, `<h1>${escape(report.title)}</h1>${terms}${action}`)
}

export async function reportAccessProblem(base: string, message: string, status: number) {
 const response = await reviewFrame('Report access', `<h1>Report access</h1><p role="alert">${escape(message)}</p><p><a href="${base}">Review the current agreement</a></p>`)
 return new Response(response.body, {status,headers:response.headers})
}
