import type { Bindings } from '../../auth.server'
import { oneOf, text, type Actor, type Input } from '../door'
import { Refusal } from '../upload'
import { escape } from '../view'
import { pdfPageLabel, pdfTextLimits, validPdfReview, type PdfQuestion, type PdfReview } from './pdf'
import { templateBytes, type Questionnaire } from './storage'

function reviewedFields(input: Input, prefix: string) {
 return {
  number: text(input, prefix + 'number', pdfTextLimits.number, true),
  section: text(input, prefix + 'section', pdfTextLimits.section, true),
  question: text(input, prefix + 'question', pdfTextLimits.question),
  page: Number(text(input, prefix + 'page', 3)),
  page_end: Number(text(input, prefix + 'page_end', 3)),
 }
}

export async function reviewPdf(env: Bindings, q: Questionnaire, input: Input, actor: Actor, now: Date) {
 if (q.format !== 'pdf') throw new Refusal('Choose a PDF questionnaire.', 409)
 const review = JSON.parse(q.mapping_json) as PdfReview
 if (review.reviewed || input.revision !== String(review.revision)) throw new Refusal('The review changed. Reopen the questionnaire to see the current list.', 409)
 const questions = JSON.parse(q.questions_json) as PdfQuestion[]
 const operation = oneOf(input, 'operation', ['edit', 'merge', 'split', 'confirm'] as const)
 if (operation !== 'confirm') {
  const index = questions.findIndex(question => question.id === input.question_id)
  const first = questions[index], next = questions[index + 1]
  if (!first) throw new Refusal('Choose a question in this questionnaire.')
  if (operation === 'merge') {
   if (!next) throw new Refusal('Choose a question followed by the question to merge.')
   questions.splice(index, 2, { ...first, question: first.question + ' ' + next.question, page_end: Math.max(first.page_end, next.page_end) })
  } else {
   const edited = { ...first, ...reviewedFields(input, '') }
   if (operation === 'split') {
    const id = 'pdf-' + (Math.max(...questions.map(question => Number(question.id.slice(4)))) + 1)
    questions.splice(index, 1, edited, { ...first, ...reviewedFields(input, 'second_'), id })
   } else {
    questions[index] = edited
   }
  }
  questions.forEach((question, index) => { question.row = index + 1 })
 }
 const updated = { ...review, revision: review.revision + 1, reviewed: operation === 'confirm' }
 if (!validPdfReview(updated, questions)) throw new Refusal('Keep questions in PDF page order and within the field and page limits.')
 if (operation === 'confirm') await templateBytes(env, q)
 const [saved] = await env.DB.batch([
  env.DB.prepare("UPDATE questionnaires SET mapping_json=?, questions_json=? WHERE id=? AND format='pdf' AND mapping_json=?")
   .bind(JSON.stringify(updated), operation === 'confirm' ? q.questions_json : JSON.stringify(questions), q.id, q.mapping_json),
  env.DB.prepare("INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason,revision) SELECT ?,'owner',?,?,?,?,'succeeded',?,?,'',? WHERE changes()=1")
   .bind(crypto.randomUUID(), actor.id, actor.name, 'questionnaire.pdf-' + operation, 'questionnaire:' + q.id, questions.length + ' questions', now.toISOString(), String(updated.revision)),
 ])
 if (!saved.meta.changes) throw new Refusal('The review changed. Reopen the questionnaire to see the current list.', 409)
 return { review: updated, questions }
}

function questionFields(q: PdfQuestion, pages: number, prefix = '', blank = false) {
 return `<label>Question number<input name="${prefix}number" maxlength="${pdfTextLimits.number}" value="${escape(blank ? '' : q.number)}"></label>
 <label>Section<input name="${prefix}section" maxlength="${pdfTextLimits.section}" value="${escape(q.section)}"></label>
 <label>First PDF page<input name="${prefix}page" type="number" min="1" max="${pages}" value="${q.page}" required></label>
 <label>Last PDF page<input name="${prefix}page_end" type="number" min="1" max="${pages}" value="${q.page_end}" required></label>
 <label>Question text<textarea name="${prefix}question" maxlength="${pdfTextLimits.question}" required>${escape(blank ? '' : q.question)}</textarea></label>`
}

export function pdfReviewView(base: string, review: PdfReview, questions: PdfQuestion[]) {
 const action = base + '/pdf-review'
 const version = `<input type="hidden" name="revision" value="${review.revision}">`
 return `<section><h2>${review.reviewed ? 'Reviewed PDF questions' : 'Review extracted PDF questions'}</h2>
 <p><a href="${base}/original">Download original PDF</a> · ${review.page_count} PDF pages</p>
 ${review.pages_without_text?.length ? `<p>No questionnaire text was extracted from these pages: ${review.pages_without_text.join(', ')}. Check them in the original PDF.</p>` : ''}
 ${review.reviewed ? '' : '<p>Compare the list with the original PDF. Correct the text and references, merge adjacent entries, or split an entry into two. Confirm the question list before drafting.</p>'}
 <ol>${questions.map((q, i) => {
  const field = version + `<input type="hidden" name="question_id" value="${q.id}">`
  return `<li><p><strong>${q.number ? escape(q.number) + ' · ' : ''}${escape(q.question)}</strong></p>
   <p>${q.section ? escape(q.section) + ' · ' : ''}${pdfPageLabel(q)}</p>
   ${review.reviewed ? '' : `<details><summary>Edit question</summary><form method="post" action="${action}">${field}${questionFields(q, review.page_count)}<button name="operation" value="edit">Save question</button></form></details>
   <details><summary>Split question</summary><form method="post" action="${action}">${field}<fieldset><legend>First question</legend>${questionFields(q, review.page_count)}</fieldset><fieldset><legend>Second question</legend>${questionFields(q, review.page_count, 'second_', true)}</fieldset><button name="operation" value="split">Save split</button></form></details>
   ${i < questions.length - 1 ? `<form method="post" action="${action}">${field}<button name="operation" value="merge">Merge with next question</button></form>` : ''}`}
   </li>`
 }).join('')}</ol>
 ${review.reviewed ? '' : `<form method="post" action="${action}">${version}<button name="operation" value="confirm">Confirm reviewed question list</button></form>`}</section>`
}
