import type { Bindings } from '../../../auth.server'
import { auditStatement, type Actor } from '../../door'
import { Refusal } from '../../upload'
import { safeHeaders } from '../frame'
import { accessPopulations } from './access-sampling'
import type { Engagement } from './storage'

const columns = [
 'engagement_id', 'population_id', 'population_kind', 'period_from_utc', 'period_to_exclusive_utc', 'retrieved_at',
 'source', 'source_query', 'completeness', 'record_count', 'coverage_gaps', 'generated_by_auditor_id', 'selection_id', 'sample_seed',
 'sample_algorithm', 'sample_size', 'selected_at', 'selected_by_auditor_id', 'review_id', 'review_name', 'review_period_from',
 'review_period_to', 'completed_at', 'review_sources', 'sample_decision', 'sample_position', 'request_id', 'request_path',
]

function cell(value: string | number | undefined) {
 const text = String(value ?? '')
 const safe = /^[\t\r\n]|^\s*[=+\-@]/u.test(text) ? "'" + text : text
 return '"' + safe.replaceAll('"', '""') + '"'
}

export async function accessPopulationCsv(
 env: Bindings, engagement: Engagement, id: string, base: string,
 actor: Actor & { kind?: 'system' }, now: Date,
) {
 const [population] = await accessPopulations(env, engagement, id)
 if (!population) throw new Refusal('Access-review population not found.', 404)
 const selection = population.selection
 const requests = new Map(selection?.requests.map(request => [request.review_id, request]))
 const metadata = [
  engagement.id, population.id, population.kind, population.period.from, population.period.to_exclusive, population.retrieved_at,
  population.source, population.query, population.completeness, population.record_count, JSON.stringify(population.gaps), population.auditor_id,
  selection?.id, selection?.seed, selection?.algorithm, selection?.sample_size, selection?.selected_at, selection?.auditor_id,
 ]
 const rows = population.records.map(review => {
  const request = requests.get(review.id)
  return [
   ...metadata, review.id, review.name, review.period_from, review.period_to, review.completed_at, JSON.stringify(review.sources),
   request ? 'selected' : selection ? 'not selected' : 'pending', request?.position, request?.request_id,
   request && base + '/requests/' + request.request_id,
  ]
 })
 // Preserve source coverage and the gaps even when the snapshot has no records.
 if (!rows.length) rows.push([...metadata, ...Array(columns.length - metadata.length).fill('')])
 const body = [columns, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
 await auditStatement(env, actor, 'audit.access-population.exported', engagement.id, now, 'succeeded', 'csv', { revision: id }).run()
 return new Response(body, { headers: {
  ...safeHeaders,
  'content-type': 'text/csv; charset=utf-8',
  'content-disposition': `attachment; filename="access-review-population-${id}.csv"`,
 } })
}
