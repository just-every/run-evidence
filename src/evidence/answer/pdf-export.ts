import { docx } from '../program/documents/docx'
import { pdfPageLabel, type PdfQuestion } from './pdf'

export const docxMediaType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export function pdfAnswerDocument(name: string, questions: PdfQuestion[], answers: Map<string, string>) {
 return docx({
  title: name,
  subtitle: 'Approved questionnaire answers',
  notice: '',
  sections: questions.map(q => ({
   id: q.id,
   heading: q.number ? q.number + ' · ' + q.question : q.question,
   status: 'prefilled',
   statements: [
    { text: q.section ? q.section + ' · ' + pdfPageLabel(q) : pdfPageLabel(q), cites: [] },
    ...(answers.get(q.id) ?? '').split('\n').map(text => ({ text, cites: [] })),
   ],
  })),
 })
}
