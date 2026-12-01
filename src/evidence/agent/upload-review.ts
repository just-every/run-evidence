import type { Bindings } from '../../auth.server'
import { anchoredPeriod, scheduleAt, type ScheduleRow } from '../cadence'
import { auditStatement, type Actor } from '../door'
import { hash } from '../framework/model'
import { validDate, type Cadence, type Receipt } from '../model'
import { Refusal } from '../upload'
import { readPdfText } from '../vendor/review-model'

const accessReview = /\baccess[\s-]+reviews?\b/i
const dateLabel = /^(?:(?:access )?review date|reviewed on|review completed(?: on|(?=\s*[:–-])))\b\s*[:–-]?\s*(.*)$/i
const explicitDate = /^(\d{4}-\d{2}-\d{2})(?:\s+(?:UTC|\(UTC\)))?$/i
const signOffLabel = /^(?:reviewer sign[ -]?off|reviewer signature|signed off by|approved by)\s*:\s*(.*)$/i
const personName = /^\p{L}[\p{L}\p{M}.'’\p{Pd}]*(?:\s+\p{L}[\p{L}\p{M}.'’\p{Pd}]*)+$/u
const unsigned = /\b(?:pending|missing|unsigned|unapproved|required|draft|not|none|unknown|unassigned|n\/?a|tbd|awaiting|to be (?:signed|completed)|reviewer name|name here|sign here)\b/i
const action = 'agent.evidence-review-decided'
export const dispositions = ['accepted', 'dismissed'] as const
type Disposition = typeof dispositions[number]
type Citation = { page: number; quote: string }
type Decision = { detail: Disposition; actor_name: string; at: string }
type RequirementContext = { wording: string; control: string; cadence: Cadence }
type Finding = {
 verdict: 'Likely meets' | 'Outdated' | 'Missing element'
 explanation: string
 citations: Citation[]
}
export type UploadReview = { unavailable: string } | (Finding & {
 wording: string; from: string; to: string; fingerprint: string; decision: Decision | null
})

function check(pages: string[], from: string, to: string, row: Receipt): Finding {
 const lines = pages.flatMap((text, index) => text.split('\n').map(quote => ({ page: index + 1, quote: quote.trim() })).filter(line => line.quote))
 const heading = lines.find(line => accessReview.test(line.quote))
 const dated = lines.flatMap(line => {
  const value = dateLabel.exec(line.quote)?.[1]
  return value === undefined ? [] : [{ line, date: explicitDate.exec(value)?.[1] }]
 })
 const dates = new Set(dated.map(row => row.date)), date = dated[0]
 const signOffs = lines.filter(line => signOffLabel.test(line.quote))
 const incomplete = signOffs.find(line => {
  const signer = signOffLabel.exec(line.quote)![1].trim()
  return signer.length > 120 || !personName.test(signer) || unsigned.test(signer)
 })
 const cite = (...rows: (Citation | undefined)[]) => [...new Set(rows.filter((line): line is Citation => !!line))].map(line => {
  const start = line === heading ? Math.max(0, line.quote.search(accessReview) - 80) : 0
  return { page: line.page, quote: line.quote.slice(start, start + 320) }
 })

 if (!heading) return { verdict: 'Missing element', explanation: 'No access review was identified in the readable text.', citations: cite(lines[0]) }
 if (dates.size !== 1 || !validDate(date?.date)) return { verdict: 'Missing element', explanation: 'A single explicit review date is needed in YYYY-MM-DD format.', citations: cite(heading, date?.line, dated.find(other => other.date !== date?.date)?.line) }
 if (date.date < from) return { verdict: 'Outdated', explanation: 'The review date precedes the requirement period.', citations: cite(date.line) }
 if (date.date > to || date.date > row.added_at.slice(0, 10)) return { verdict: 'Missing element', explanation: 'The review date must fall within the requirement period and be on or before upload.', citations: cite(date.line) }
 if (date.date < row.covered_from || date.date > row.covered_to) return { verdict: 'Missing element', explanation: 'The review date falls outside the covered dates recorded on this receipt.', citations: cite(date.line) }
 if (!signOffs.length || incomplete) return { verdict: 'Missing element', explanation: 'A reviewer sign-off is missing or incomplete in the readable text, including a named reviewer.', citations: cite(date.line, incomplete) }
 return { verdict: 'Likely meets', explanation: 'The PDF records an access review dated within the requirement period and a named reviewer sign-off.', citations: cite(heading, date.line, signOffs[0]) }
}

export async function uploadReview(env: Bindings, row: Receipt, bytes: ArrayBuffer | null): Promise<UploadReview | null> {
 const pdf = !!bytes && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-'
 if (row.origin !== 'manually-asserted' || (!pdf && !row.filename.toLowerCase().endsWith('.pdf') && row.media_type !== 'application/pdf')) return null
 const requirement = await env.DB.prepare(`SELECT r.cadence,
  COALESCE((SELECT name FROM requirement_revisions WHERE requirement_id=r.id AND effective_at<=? ORDER BY revision DESC LIMIT 1),r.name) AS wording,
  COALESCE((SELECT name FROM control_revisions WHERE control_id=c.id AND effective_at<=? ORDER BY revision DESC LIMIT 1),c.name) AS control
  FROM requirements r JOIN controls c ON c.id=r.control_id WHERE r.id=?`)
  .bind(row.added_at, row.added_at, row.requirement_id).first<RequirementContext>()
 if (!requirement || !accessReview.test(`${requirement.wording}\n${requirement.control}`)) return null
 if (!bytes) return { unavailable: 'The original PDF is unavailable for review.' }
 if (!pdf) return { unavailable: 'The retained file could not be read as a PDF.' }
 let pages: string[]
 try { pages = await readPdfText(bytes) }
 catch (error) {
  if (!(error instanceof Refusal)) throw error
  return { unavailable: 'The PDF needs readable text and must be within the reader’s page and text limits.' }
 }

 const schedules = await env.DB.prepare('SELECT * FROM requirement_schedules WHERE requirement_id=? AND effective_from<=? ORDER BY effective_from,rowid').bind(row.requirement_id, row.added_at).all<ScheduleRow>()
 const schedule = scheduleAt(requirement.cadence, schedules.results, Date.parse(row.added_at))
 const { from, to } = schedule.anchor === 'effective-date'
  ? { from: row.covered_from, to: row.covered_to }
  : anchoredPeriod(schedule, row.covered_to)
 const finding = check(pages, from, to, row)
 const fingerprint = await hash(JSON.stringify(['access-review-v1', row.id, row.sha256, requirement.wording, requirement.control, from, to, finding]))
 const decision = await env.DB.prepare("SELECT detail,actor_name,at FROM product_audit WHERE action=? AND subject=? AND revision=? AND outcome='succeeded'")
  .bind(action, `receipt:${row.id}`, fingerprint).first<Decision>()
 return { ...finding, wording: requirement.wording, from, to, fingerprint, decision }
}

export async function decideUploadReview(env: Bindings, actor: Actor, row: Receipt, review: UploadReview | null, fingerprint: string, disposition: Disposition, now: Date) {
 if (!review || 'unavailable' in review || fingerprint !== review.fingerprint) throw new Refusal('The finding changed or is unavailable. Reopen the receipt to review it.', 409)
 const result = await auditStatement(env, actor, action, `receipt:${row.id}`, now, 'succeeded', disposition, { revision: fingerprint, once: true }).run()
 if (!result.meta.changes) throw new Refusal('This finding already has a decision.', 409)
}
