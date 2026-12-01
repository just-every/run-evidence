import { page } from '../view'
import { escape, slab } from '../ui'
import { table } from '../program/view'
import { reviewFrame } from '../review/frame'
import type { ownerReports } from './reports'
import { reportRequestPath } from './reports'
import { when } from '../format'

export function ownerReportsPage(data:Awaited<ReturnType<typeof ownerReports>>,owner:string) {
 const publish=slab(`<section><h2>Publish a report listing</h2><p>Upload the signed report as evidence, then choose its PDF receipt. The public listing shows its title. Approved links always open the selected original.</p>
  ${data.public_enabled?'':'<p>The public trust center is off. <a href="/app/trust#trust-settings">Enable it in trust settings</a> to show report listings.</p>'}
  ${data.receipts.length?`<form method="post" action="/app/trust/reports">
   <label>Public report title<input name="title" required maxlength="200" placeholder="SOC 2 Type II report"></label>
   <label>Exact PDF receipt<select name="receipt_id" required><option value="">Choose a receipt</option>${data.receipts.map(r=>`<option value="${escape(r.id)}">${escape(r.filename)} · ${escape(r.covered_from)} to ${escape(r.covered_to)} · SHA-256 ${escape(r.sha256)}</option>`).join('')}</select></label>
   <button>Publish restricted report</button></form>`:'<p><a href="/app">Open the evidence desk</a> to upload an eligible PDF.</p>'}</section>`)
 const listings=slab(`<section><h2>Published reports</h2>${table(['Report listing','Original PDF','Published'],data.listings.map(r=>[
  `<span id="record-${escape(r.id)}">${escape(r.title)}</span>`+(r.eligible?'':' · Source unavailable'),`<a href="/app/receipts/${escape(r.receipt_id)}">${escape(r.filename)}</a><br><code>${escape(r.sha256)}</code>`,
  escape(r.published_name)+' · '+when(r.published_at),
 ]),'Published reports')}</section>`)
 const requests=slab(`<section><h2>Prospect requests</h2>${table(['Report','Prospect','Request','Decision'],data.requests.map(r=>{
  const path='/app/trust/reports/requests/'+escape(r.id)
  const report=`<span id="record-${escape(r.id)}">${escape(r.title)}</span>`
  if(r.decision) {
   const status=r.decision==='denied'?'Denied':r.revoked_at?'Revoked':!r.has_local_grant?'Approved · link inactive after restore':r.expires_at!<=data.now?'Expired':'Approved'
   const revoke=status==='Approved'?`<form method="post" action="${path}/revoke"><button class="button-secondary">Revoke download link</button></form>`:''
   return [report,escape(r.company)+'<br>'+escape(r.email),escape(r.reason)+'<br>'+when(r.requested_at),
    `<strong>${status}</strong> · ${escape(r.reviewed_name)} · ${when(r.reviewed_at)}<br>${escape(r.review_reason)}${r.expires_at?'<br>Expires '+when(r.expires_at):''}${revoke}`]
  }
  return [report,escape(r.company)+'<br>'+escape(r.email),escape(r.reason)+'<br>'+when(r.requested_at),
   `${r.can_approve?`<form method="post" action="${path}/approve"><label>Expiry date (UTC)<input name="expires_at" type="date" required></label>
    <label>Approval reason<textarea name="reason" required maxlength="1000"></textarea></label><button>Approve and issue link</button></form>`:'<p>Approval unavailable. Check the public trust center, report and original request.</p>'}
    <form method="post" action="${path}/deny"><label>Denial reason<textarea name="reason" required maxlength="1000"></textarea></label><button class="button-secondary">Deny request</button></form>`]
 }),'Prospect requests')}</section>`)
 return page('Restricted reports',`<p><a href="/app/trust">Trust updates</a> · <a href="/trust">Public trust center</a></p>${publish}${listings}${requests}`,200,{owner,active:'folders'})
}

export function reportRequestPage(report:{id:string;title:string}) {
 return reviewFrame('Request report access',`<h1>Request report access</h1><section class="panel"><h2>${escape(report.title)}</h2>
  <p>If the owner approves your request, they will send a download link to the email below.</p>
  <form method="post" action="${escape(reportRequestPath(report.id))}">
  <label>Work email<input type="email" name="email" required maxlength="254"></label>
  <label>Company<input name="company" required maxlength="200"></label>
  <label>Reason for requesting this report<textarea name="reason" required maxlength="1000"></textarea></label>
  <button>Submit access request</button></form></section><p><a href="/trust">Back to the trust center</a></p>`)
}
export function reportRequestedPage(code:string) {
 return reviewFrame('Report access requested',`<h1>Report access requested</h1><p>Save this private request code. You will need it with the download link if the owner approves your request. The code is shown once.</p>
  <label>Request code<input readonly value="${escape(code)}"></label><p><a href="/trust">Back to the trust center</a></p>`)
}
export function reportDownloadPage(title:string,path:string) {
 return reviewFrame('Download report',`<h1>Download report</h1><section class="panel"><h2>${escape(title)}</h2>
  <form method="post" action="${escape(path)}"><label>Private request code<input name="request_code" required minlength="64" maxlength="64" autocomplete="off"></label>
  <button>Download original PDF</button></form></section>`)
}
