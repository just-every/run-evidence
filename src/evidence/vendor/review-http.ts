import { ownerRoutes,readInput,done,json,text,uuid,auditStatement,type OwnerContext,type Route } from '../door'
import { page,escape } from '../view'
import { Refusal } from '../upload'
import { people } from '../program/people'
import { documents,documentBytes } from './storage'
import { fieldKinds } from './review-model'
import { prepareReview,prepareOcrReview,ocrSource,prepareQuestionnaireReview,correctReview,decideReview,reviewData,vendorObligations } from './review-storage'
const id=`(${uuid})`,both=(p:string)=>new RegExp(`^/(?:app|api)${p}$`)
const ocrAssets = { scripts: ['/vendor-ocr.js'], workers: true }
const opts=(rows:{id:string;name:string}[])=>rows.map(p=>`<option value="${p.id}">${escape(p.name)}</option>`).join('')
export function vendorReviewHandler(clock:()=>Date) {
 const routes:Route[]=[
  {method:'POST',pattern:both(`/vendors/${id}/requests/${id}/reviews`),run:async(c,m)=>{const r=await prepareQuestionnaireReview(c.env,m[1],m[2],c.actor,c.now);return done(c,`/app/vendors/${m[1]}/document-reviews/${r.id}`,r,201)}},
  {method:'GET',pattern:both('/vendors/obligations'),run:async c=>{const rows=await vendorObligations(c.env);return c.isApi?json({obligations:rows}):page('Vendor control obligations',`<p>CUECs stay open until mapped to one of your controls. Accepting an unaddressed CUEC records the decision and keeps it open. Installation-wide obligations are separate from framework percentages.</p>${rows.map(r=>`<section><h2>${escape(r.vendor_name)}</h2><p>${escape(r.body)}</p><p>${r.control_id?`Mapped to <a href="/app/controls/${r.control_id}">${r.control_id}</a>`:`Open · ${r.accepted_unaddressed?'accepted as unaddressed':'unmapped'}`}</p><a href="/app/vendors/${r.vendor_id}/document-reviews/${r.review_id}">Approved cited review</a></section>`).join('')||'<p>No approved CUECs recorded.</p>'}`,200,{owner:c.actor.name,active:'vendors'})}},
  {method:'POST',pattern:both(`/vendors/${id}/review-settings`),run:async(c,m)=>{const input=await readInput(c.request),n=Number(text(input,'bridge_months',2));if(!Number.isInteger(n)||n<1||n>24)throw new Refusal('Bridge window must be 1 to 24 calendar months.');await c.env.DB.batch([c.env.DB.prepare('INSERT INTO vendor_review_settings(vendor_id,bridge_months) VALUES(?,?) ON CONFLICT(vendor_id) DO UPDATE SET bridge_months=excluded.bridge_months').bind(m[1],n),auditStatement(c.env,c.actor,'vendor.bridge-window','vendor:'+m[1],c.now,'succeeded',n+' calendar months')]);return done(c,'/app/vendors/'+m[1],{bridge_months:n})}},
  {method:'GET',pattern:both(`/vendors/${id}/documents/${id}/reviews`),run:reviewList},
  {method:'GET',pattern:new RegExp(`^/api/vendors/${id}/documents/${id}/reviews/ocr$`),run:async(c,m)=>{
   const { doc, pages } = await ocrSource(c.env, m[1], m[2])
   return json({ document_sha256: doc.sha256, page_count: pages.length, unreadable_pages: pages.flatMap((text, i) => text.trim() ? [] : [i + 1]) })
  }},
  {method:'POST',pattern:new RegExp(`^/api/vendors/${id}/documents/${id}/reviews/ocr$`),run:async(c,m)=>{
   const review = await prepareOcrReview(c.env, m[1], m[2], c.request, c.actor, c.now)
   return json({ id: review.id, location: `/app/vendors/${m[1]}/document-reviews/${review.id}` }, 201)
  }},
  {method:'POST',pattern:both(`/vendors/${id}/documents/${id}/reviews`),run:async(c,m)=>{const r=await prepareReview(c.env,m[1],m[2],c.actor,c.now);return done(c,`/app/vendors/${m[1]}/document-reviews/${r.id}`,r,201)}},
  {method:'GET',pattern:both(`/vendors/${id}/document-reviews/${id}`),run:async(c,m)=>{
   const d=await reviewData(c.env,m[1],m[2],c.now);if(c.isApi)return json(d)
   const base=`/app/vendors/${m[1]}/document-reviews/${m[2]}`,controls=(await c.env.DB.prepare('SELECT id,name FROM controls ORDER BY name').all<{id:string;name:string}>()).results
   return page('Vendor document review',`<p>Revision ${d.review.revision} · ${d.decision?'Decision recorded':'Proposal only; no findings or mappings applied'}</p><p>Exact fingerprint <code>${d.review.snapshot_hash}</code></p>${d.snapshot.source_format==='utf8-text'?'<p>UTF-8 text source. Page boundaries are form-feed characters, not rendered PDF pages; no images or OCR are claimed.</p>':''}${d.snapshot.ocr_pages ? '<p>This proposal includes an on-device OCR pass. Compare recognized text with the original pages before recording a decision.</p>' : ''}<h2>Bridge-letter coverage</h2><p>${escape(d.bridge.state)} · ${escape(d.bridge.message)} · ${d.bridge.months} calendar months</p><h2>Extracted fields</h2>${d.snapshot.fields.map(f=>`<section><h3>${escape(f.kind)}</h3><p>${escape(f.value)}</p><blockquote>${escape(f.quote)}</blockquote><a href="/app/vendors/${m[1]}/document-reviews/${m[2]}/pages/${f.page}">Source page ${f.page}</a></section>`).join('')}<h2>Needs inspection</h2><ul>${d.snapshot.unresolved.map(x=>`<li>${escape(x)}</li>`).join('')}</ul><details><summary>All extracted pages</summary>${d.snapshot.pages.map((_,i)=>`<p><a href="${base}/pages/${i+1}">Page ${i+1}</a></p>`).join('')}</details>${d.decision?`<h2>${escape(String(d.decision.decision))}</h2><p>Named reviewer ${escape(String(d.decision.reviewer_name))} · ${escape(String(d.decision.reason))}</p>`:`<h2>Correct an extraction</h2><form method="post" action="${base}/correct"><input type="hidden" name="snapshot_hash" value="${d.review.snapshot_hash}"><label>Field<select name="field_id" aria-label="Field">${d.snapshot.fields.map(f=>`<option value="${f.id}">${escape(f.kind+': '+f.value.slice(0,70))}</option>`).join('')}${fieldKinds.map(k=>`<option value="new:${k}">Add omitted ${k}</option>`).join('')}</select></label><label>Corrected value<textarea name="value" required maxlength="4000"></textarea></label><label>Source page<input type="number" name="page" min="1" max="${d.snapshot.pages.length}" required></label><label>Exact source passage<textarea name="quote" required maxlength="4000"></textarea></label>${d.snapshot.ocr_pages?.length ? '<label><input type="checkbox" name="reviewer_transcription" value="yes"> I transcribed this passage from the original OCR page image</label>' : ''}<label>Correction reason<input name="reason" maxlength="500" required></label><button>Retain corrected revision</button></form><h2>Decide this exact revision</h2><form method="post" action="${base}/decision"><input type="hidden" name="snapshot_hash" value="${d.review.snapshot_hash}"><label>Named reviewer<select name="reviewer_person_id" aria-label="Named reviewer" required><option value="">Select from People</option>${opts(await people(c.env))}</select></label>${d.snapshot.fields.filter(f=>f.kind==='cuec').map(f=>`<label>${escape(f.value)}<select name="mapping_${f.id}" aria-label="${escape(f.value)}"><option value="">Unmapped: keep obligation open</option><option value="unaddressed">Explicitly accept as unaddressed (still open)</option>${opts(controls)}</select></label>`).join('')}<label>Decision<select name="decision"><option value="approved">Approve findings, CUECs and proposed tier impact</option><option value="rejected">Reject; change nothing</option></select></label><label>Decision reason<input name="reason" maxlength="1000" required></label><button>Record exact decision</button></form>`}<h2>Proposal history</h2><ul>${d.history.map((r:any)=>`<li><a href="/app/vendors/${m[1]}/document-reviews/${r.id}">Revision ${r.revision}</a> · ${escape(r.reason)}</li>`).join('')}</ul><p><a href="/app/vendors/obligations">CUEC readiness obligations</a></p><p><a href="/app/vendors/${m[1]}">Vendor diligence</a></p>`,200,{owner:c.actor.name,active:'vendors'})
  }},
  {method:'POST',pattern:both(`/vendors/${id}/document-reviews/${id}/correct`),run:async(c,m)=>{const r=await correctReview(c.env,m[1],m[2],await readInput(c.request),c.actor,c.now);return done(c,`/app/vendors/${m[1]}/document-reviews/${r.id}`,r,201)}},
  {method:'POST',pattern:both(`/vendors/${id}/document-reviews/${id}/decision`),run:async(c,m)=>done(c,`/app/vendors/${m[1]}/document-reviews/${m[2]}`,await decideReview(c.env,m[1],m[2],await readInput(c.request),c.actor,c.now))},
  {method:'GET',pattern:both(`/vendors/${id}/document-reviews/${id}/pages/(\\d+)`),run:sourcePage},
 ];return ownerRoutes(routes,clock)
}

async function reviewList(c: OwnerContext, [, vendor, document]: RegExpExecArray) {
 const doc = (await documents(c.env, vendor)).find(d => d.id === document)
 if (!doc) throw new Refusal('Document not found.', 404)
 const { results: rows } = await c.env.DB.prepare('SELECT id,revision,reason,proposed_at FROM vendor_document_reviews WHERE document_id=? ORDER BY revision').bind(document).all<{ id: string; revision: number; reason: string }>()
 if (c.isApi) return json({ reviews: rows })
 const ocr = doc.kind === 'soc2' && (doc.media_type === 'application/pdf' || /\.pdf$/i.test(doc.filename))
 const path = `/vendors/${vendor}/documents/${document}`
 return page('Cited document reviews', `
  <p>${escape(doc.filename)} · Original sha256 <code>${doc.sha256}</code></p>
  <p>Prepare a review from searchable PDF text or a UTF-8 .txt report. Findings, tier changes and CUEC mappings require a named reviewer’s approval.</p>
  <form method="post" action="/app${path}/reviews"><button>Prepare cited review</button></form>
  ${ocr ? `<p>For a scanned SOC 2 PDF, recognize English text on this device. The review saves the recognized text and flags unreadable pages for inspection.</p>
  <button type="button" disabled data-vendor-ocr="/api${path}/reviews/ocr" data-original="/api${path}/download">Prepare review with on-device OCR</button>
  <p role="status" data-ocr-status></p><noscript><p>On-device OCR requires JavaScript in this browser.</p></noscript>` : ''}
  <ul>${rows.map(r => `<li><a href="/app/vendors/${vendor}/document-reviews/${r.id}">Revision ${r.revision}: ${escape(r.reason)}</a></li>`).join('')}</ul>`,
  200, { owner: c.actor.name, active: 'vendors', ...(ocr ? ocrAssets : {}) })
}

async function sourcePage(c: OwnerContext, [, vendor, review, pageNumber]: RegExpExecArray) {
 const d = await reviewData(c.env, vendor, review, c.now), n = Number(pageNumber)
 if (!Number.isInteger(n) || n < 1 || n > d.snapshot.pages.length) throw new Refusal('Cited page not found.', 404)
 const doc = (await documents(c.env, vendor)).find(x => x.id === d.review.document_id)
 if (!doc || doc.sha256 !== d.snapshot.document_sha256 || !await documentBytes(c.env, doc)) throw new Refusal('Original bytes unavailable or changed.', 409)
 await auditStatement(c.env, c.actor, 'vendor.source-page', 'vendor:' + vendor, c.now, 'succeeded', 'page ' + n, { revision: doc.sha256 }).run()
 const source = d.snapshot.pages[n - 1]
 const format = d.snapshot.source_format ?? (doc.media_type === 'application/pdf' ? 'pdf' : 'questionnaire')
 const ocr = d.snapshot.ocr_pages !== undefined
 const method = d.snapshot.ocr_pages?.includes(n) ? 'ocr' : ocr && !source.trim() ? 'unreadable' : 'text'
 const transcriptions = [...new Set(d.snapshot.fields.filter(f => f.page === n && f.reviewer_transcription).map(f => f.quote))]
 if (c.isApi) return json({ page: n, text: source, document_sha256: doc.sha256, source_format: format,
  ...(ocr ? { extraction_method: method } : {}), ...(transcriptions.length ? { reviewer_transcriptions: transcriptions } : {}) })
 const path = `/vendors/${vendor}/documents/${doc.id}/download`
 const description = method === 'ocr' ? 'Recognized with on-device OCR. Compare this text with the original page.' :
  method === 'unreadable' ? 'OCR could not read this page. It remains unresolved.' :
  format === 'utf8-text' ? 'Text pages follow form-feed page breaks.' :
  format === 'pdf' ? 'Text extracted from the PDF text layer.' : 'Each questionnaire source page contains one question.'
 return page('Original document page', `
  <h2>Page ${n} of ${d.snapshot.pages.length}</h2>
  <p>Retained source text from original sha256 <code>${doc.sha256}</code>. ${description}</p>
  <pre>${escape(source)}</pre>
  ${transcriptions.length ? `<h3>Reviewer transcriptions from the page image</h3>${transcriptions.map(quote => `<blockquote>${escape(quote)}</blockquote>`).join('')}` : ''}
  ${ocr ? `<figure><figcaption>Original PDF page ${n}</figcaption>
  <p role="status" data-ocr-status>Loading original PDF page on this device…</p>
  <canvas hidden aria-label="Original PDF page ${n}" data-vendor-pdf-page="${n}" data-original="/api${path}" data-sha256="${doc.sha256}"></canvas></figure>` : ''}
  <p><a href="/app${path}${format === 'pdf' ? '#page=' + n : ''}">${format === 'pdf' ? 'Download original PDF; page ' + n : format === 'utf8-text' ? 'Download original text report' : 'Download original source transcript'}</a></p>
  <a href="/app/vendors/${vendor}/document-reviews/${review}">Return to review</a>`,
  200, { owner: c.actor.name, active: 'vendors', ...(ocr ? { ...ocrAssets, styles: ['/review.css'] } : {}) })
}
