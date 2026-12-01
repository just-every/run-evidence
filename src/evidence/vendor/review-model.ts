import { extractText, getDocumentProxy } from 'unpdf'
import { Refusal } from '../upload'
export const fieldKinds=['report-type','period','auditor','opinion','exception','subservice','cuec','finding','detail'] as const
export interface Field {id:string;kind:typeof fieldKinds[number];value:string;page:number;quote:string;reviewer_transcription?:true}
export interface Extraction {document_id:string;document_sha256:string;pages:string[];source_format?:'pdf'|'utf8-text'|'questionnaire';ocr_pages?:number[];fields:Field[];unresolved:string[]}
export const maxPdfPages = 250
export const maxSourceCharacters = 500000
export const isPdf = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-'

// Inspect the text layer before browser OCR so its output can fill only pages
// without native text and retain the original physical page order.
export async function readPdfText(bytes: ArrayBuffer): Promise<string[]> {
 if (!isPdf(bytes)) throw new Refusal('Select an original PDF for OCR.', 422)
 try {
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  try {
   if (!pdf.numPages || pdf.numPages > maxPdfPages) throw Error()
   const { text } = await extractText(pdf, { mergePages: false })
   if (text.join('').length > maxSourceCharacters) throw Error()
   return text
  } finally { await pdf.loadingTask.destroy() }
 } catch { throw new Refusal('This PDF could not be read or exceeds 250 pages / 500,000 text characters.', 422) }
}
// Plain text retains explicit form-feed page boundaries.
export async function readDocumentPages(bytes:ArrayBuffer,filename:string,mediaType:string){
 if(filename.toLowerCase().endsWith('.txt')&&['text/plain','application/octet-stream'].includes(mediaType)){
  let text:string
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw new Refusal('Text reports must be valid UTF-8; no review was prepared.',422)}
  if(text.length>500000||/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text))throw new Refusal('Text report is binary or exceeds 500,000 characters; no review was prepared.',422)
  const pages=text.replace(/\r\n?/g,'\n').split('\f')
  if(pages.length>250||!pages.some(p=>p.trim()))throw new Refusal('Text reports require nonempty text and at most 250 form-feed pages.',422)
  return {pages,source_format:'utf8-text' as const}
 }
 if(!isPdf(bytes))throw new Refusal('Automatic review supports PDFs and UTF-8 .txt reports. This format is unsupported; no review was prepared.',422)
 const pages = await readPdfText(bytes)
 if (!pages.some(p => p.trim())) throw new Refusal('This PDF has no readable text. For a scanned SOC 2 PDF, prepare the review with on-device OCR.', 422)
 return {pages,source_format:'pdf' as const}
}
export function extractFields(id:string,digest:string,pages:string[],kind:string):Extraction {
 const fields:Field[]=[]
 const add=(kind:Field['kind'],value:string,page:number,quote:string)=>{if(value.trim()&&!fields.some(f=>f.kind===kind&&f.value===value.trim()))fields.push({id:'field-'+(fields.length+1),kind,value:value.trim(),page,quote:quote.trim()})}
 for(const [i,text] of pages.entries()) {
  const page=i+1
  for(const raw of text.split(/\n/)){const line=raw.trim();if(!line)continue
   let m:RegExpExecArray|null
   if((m=/\bSOC\s*[12]\s*(?:Report\s*)?Type\s*(II|I)\b/i.exec(line)))add('report-type',m[0],page,line)
   if((m=/(?:period(?: covered| of review)?|as.of(?: date)?)\s*[:\-]\s*(.+)/i.exec(line)))add('period',m[1],page,line)
   if((m=/(?:service auditor|independent (?:service )?auditor|auditor)\s*[:\-]\s*(.+)/i.exec(line)))add('auditor',m[1],page,line)
   if((m=/(?:opinion\s*[:\-]\s*)(unqualified|qualified|adverse|disclaimer)\b/i.exec(line)))add('opinion',m[1].toLowerCase(),page,line)
   if(/\b(?:in our opinion|we (?:do not|cannot|are unable to) express an opinion)\b/i.test(line)){
    if(/(?:do not|cannot|unable to) express|disclaim/i.test(line))add('opinion','disclaimer',page,line)
    else if(/except for|\bqualified opinion\b/i.test(line))add('opinion','qualified',page,line)
    else if(/not (?:fairly|effective|suitably)|did not operate effectively|were not operating effectively|\badverse\b/i.test(line))add('opinion','adverse',page,line)
    else if(!/\b(?:not|cannot|unable|insufficient|neither|no)\b/i.test(line)&&/fairly present|suitably designed|operat(?:e|ed|ing) effectively/i.test(line))add('opinion','unqualified',page,line)
   }
   if((m=/(?:tested.control exception|exception)\s*(?:[A-Za-z0-9.-]+)?\s*:\s*(.+)/i.exec(line))&&!/\bno exceptions?\b/i.test(m[1]))add('exception',m[1],page,line)
   if((m=/(?:subservice organization|subprocessor)\s*:\s*(.+)/i.exec(line)))add('subservice',m[1],page,line)
   if((m=/(?:CUEC|complementary user entity control)\s*(?:[A-Za-z0-9.-]+)?\s*:\s*(.+)/i.exec(line)))add('cuec',m[1],page,line)
   if((m=/(?:finding|recommendation|limitation|exception to agreement)\s*(?:[A-Za-z0-9.-]+)?\s*:\s*(.+)/i.exec(line)))add('finding',m[1],page,line)
   if(kind==='iso27001'&&(m=/(?:certificate (?:number|scope|expiry)|certification body|valid until)\s*:\s*(.+)/i.exec(line)))add('detail',m[0],page,line)
   if((kind==='baa'||kind==='dpa')&&(m=/(?:processing scope|security measures|breach notification|data return|deletion|agreement limitation)\s*:\s*(.+)/i.exec(line)))add('detail',m[0],page,line)
   if(kind==='pentest'&&(m=/(?:test scope|assessment dates|severity|unresolved vulnerability)\s*:\s*(.+)/i.exec(line)))add('detail',m[0],page,line)
  }
 }
 const conflict=new Set(fields.filter(f=>f.kind==='opinion').map(f=>f.value)).size>1?['Conflicting opinion passages: inspect and resolve every cited source statement; no single opinion is established.']:[]
 const required=kind==='soc1'||kind==='soc2'?['report-type','period','auditor','opinion','exception','subservice','cuec']:['detail','finding']
 return {document_id:id,document_sha256:digest,pages,fields,unresolved:[...conflict,...required.filter(k=>!fields.some(f=>f.kind===k)).map(k=>`${k}: not extracted; inspect every original page. Absence of extraction is not assurance of absence.`)]}
}
export function validateExtraction(value:Extraction) {
 if(value?.source_format!==undefined&&!['pdf','utf8-text','questionnaire'].includes(value.source_format))throw new Refusal('Invalid source format.')
 if(!value||!Array.isArray(value.pages)||value.pages.length>500||!Array.isArray(value.fields)||value.fields.length>2000||!Array.isArray(value.unresolved))throw new Refusal('Invalid review proposal.')
 if (value.ocr_pages !== undefined && (value.source_format !== 'pdf' || !Array.isArray(value.ocr_pages) ||
  value.ocr_pages.some((page, i) => !Number.isInteger(page) || page <= (value.ocr_pages![i - 1] ?? 0) ||
   typeof value.pages[page - 1] !== 'string' || !value.pages[page - 1].trim()))) throw new Refusal('Invalid OCR page references.')
 for (const f of value.fields) {
  if (!fieldKinds.includes(f.kind) || !Number.isInteger(f.page) || f.page < 1 || f.page > value.pages.length ||
   typeof f.value !== 'string' || !f.value.trim() || f.value.length > 4000 ||
   typeof f.quote !== 'string' || !f.quote.trim()) throw new Refusal('Each field must cite a real passage on its exact source page.')
  const validPassage = f.reviewer_transcription === undefined ? value.pages[f.page - 1].includes(f.quote) :
   f.reviewer_transcription === true && value.ocr_pages?.includes(f.page) && f.quote.length <= 4000 && f.quote.toLowerCase().includes(f.value.toLowerCase())
  if (!validPassage) throw new Refusal('Each field must cite a real passage on its exact source page.')
 }
 if(new Set(value.fields.map(f=>f.id)).size!==value.fields.length)throw new Refusal('Duplicate review field.')
}

// OCR text remains visible for inspection, but only retained fields can supply
// an OCR passage to a questionnaire after approval. A correction can replace
// the approved passage without rewriting the original machine text.
export function auditReportPassage(snapshot: Extraction, quote: string) {
 const page = snapshot.pages.findIndex((text, i) => !snapshot.ocr_pages?.includes(i + 1) && text.includes(quote))
 if (page >= 0) return { page: page + 1, text: snapshot.pages[page] }
 const field = snapshot.fields.find(f => snapshot.ocr_pages?.includes(f.page) && f.quote.includes(quote))
 return field ? { page: field.page, text: field.quote } : null
}
