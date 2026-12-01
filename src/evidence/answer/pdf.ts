import { getDocumentProxy } from 'unpdf'
import type { Question } from './format'
import { Refusal } from '../upload'

const maxPages = 250
const maxText = 500_000
export const maxPdfQuestions = 2000
export const pdfTextLimits = { number: 80, section: 300, question: 10_000 }
export const pdfMediaType = 'application/pdf'

export interface PdfQuestion extends Question {
 number: string
 page: number
 page_end: number
}
export interface PdfReview {
 revision: number
 reviewed: boolean
 page_count: number
 pages_without_text?: number[]
}

const numbered = /^((?:(?:Q(?:uestion)?\s*)?\d+(?:[.-]\d+)*(?:[a-z])?|[a-z]{1,8}[.-]?\d+(?:[.-]\d+)*))(?:[.):]|\s+[-–—])?\s+(.+)$/i
const sectionHeading = /^section\b.+/i
const heading = /^[^?!.]{1,100}:$/
const prompt = /^(?:are|can|describe|do|does|explain|has|have|how|is|list|please|provide|what|when|where|which|who|why|will)\b/i
const pageLabel = /^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*(?:of|\/)\s*\d+)$/i
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/
const validPage = (value: number, count: number) => Number.isInteger(value) && value >= 1 && value <= count

export function validPdfReview(review: PdfReview, questions: PdfQuestion[]) {
 if (!review || !Number.isSafeInteger(review.revision) || review.revision < 1 ||
     typeof review.reviewed !== 'boolean' || !validPage(review.page_count, maxPages) ||
     !Array.isArray(questions) || !questions.length || questions.length > maxPdfQuestions) return false
 const missing = review.pages_without_text
 if (missing !== undefined && (!Array.isArray(missing) ||
     missing.some((page, index) => !validPage(page, review.page_count) || page <= (missing[index - 1] ?? 0)))) return false
 const ids = new Set<string>()
 let lastPage = 1, textLength = 0
 for (const [index, q] of questions.entries()) {
  if (!q || typeof q !== 'object' || typeof q.id !== 'string' || !/^pdf-[1-9]\d*$/.test(q.id) || ids.has(q.id) ||
      q.row !== index + 1 || q.format !== 'text' || 'portal' in q ||
      !validPage(q.page, review.page_count) || !validPage(q.page_end, review.page_count) ||
      q.page < lastPage || q.page_end < q.page ||
      typeof q.question !== 'string' || !q.question.trim()) return false
  for (const [field, limit] of Object.entries(pdfTextLimits) as [keyof typeof pdfTextLimits, number][]) {
   if (typeof q[field] !== 'string' || q[field].length > limit || controls.test(q[field])) return false
   textLength += q[field].length
  }
  ids.add(q.id)
  lastPage = q.page
 }
 return textLength <= maxText
}

export async function capturePdf(bytes: Uint8Array) {
 if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Refusal('Choose a text-readable PDF questionnaire.', 422)
 const questions: PdfQuestion[] = []
 const pagesWithoutText: number[] = []
 let section = '', current: PdfQuestion | undefined, pageCount = 0, textLength = 0
 try {
  // PDF.js may take ownership of its input buffer. Keep custody bytes separate.
  const pdf = await getDocumentProxy(bytes.slice())
  try {
   pageCount = pdf.numPages
   if (!validPage(pageCount, maxPages)) throw new Refusal('Use a PDF with at most 250 pages.', 422)
   for (let page = 1; page <= pageCount; page++) {
    const pdfPage = await pdf.getPage(page)
    const content = await pdfPage.getTextContent()
    const raw = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('')
    pdfPage.cleanup()
    textLength += raw.length
    if (textLength > maxText) throw new Refusal('Use a PDF with at most 500,000 extracted text characters.', 422)
    const lines = raw.split(/\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
    if (!lines.some(line => !pageLabel.test(line))) pagesWithoutText.push(page)
    for (const [index, line] of lines.entries()) {
     if (pageLabel.test(line)) continue
     const match = numbered.exec(line)
     const startsPrompt = prompt.test(line)
     const followsFinishedQuestion = !current || /[?!.]$/.test(current.question)
     const pageHeading = index === 0 && followsFinishedQuestion &&
      numbered.test(lines[1] ?? '') && !/[?!.]$/.test(line)
     if (!match && !startsPrompt && (sectionHeading.test(line) || heading.test(line) || pageHeading)) {
      section = line.replace(/:$/, '')
      current = undefined
     } else if (match || (startsPrompt && (followsFinishedQuestion || !current?.number)) ||
                (!current && line.endsWith('?'))) {
      if (questions.length >= maxPdfQuestions) throw new Refusal('Capture at most 2,000 questions per PDF.', 422)
      const row = questions.length + 1
      current = { id: 'pdf-' + row, section, number: match?.[1] ?? '', question: match?.[2] ?? line, format: 'text', row, page, page_end: page }
      questions.push(current)
     } else if (current) {
      current.question += ' ' + line
      current.page_end = page
     }
    }
   }
  } finally {
   await pdf.loadingTask.destroy()
  }
 } catch (error) {
  if (error instanceof Refusal) throw error
  throw new Refusal('This PDF could not be read. Upload a text-readable, unlocked copy.', 422)
 }
 const review: PdfReview = { revision: 1, reviewed: false, page_count: pageCount, pages_without_text: pagesWithoutText }
 if (!questions.length) throw new Refusal('No text questions were found. Upload a text PDF with readable questions.', 422)
 if (!validPdfReview(review, questions)) throw new Refusal('The extracted questions exceed the review field limits.', 422)
 return { format: 'pdf', questions, mapping: review }
}

export const pdfPageLabel = (q: PdfQuestion) => q.page === q.page_end ? 'Page ' + q.page : 'Pages ' + q.page + '–' + q.page_end
