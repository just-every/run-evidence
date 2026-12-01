import type { Bindings } from '../../auth.server'
import { uptimeSources, isAvailabilityMonitor } from '../connect/uptime'
import { oneOf, text, uuid, type Actor, type Input } from '../door'
import { upsertResources, type Resource, type ResourceSchema } from '../resources'
import { Refusal } from '../upload'
import { sourceKey } from './model'

export const productionType = 'uptime.service'
const ownerSource = { kind: 'source-reported', ref: 'inventory:production-services', label: 'Owner-recorded production service' } as const
const serviceSchema: ResourceSchema = { fields: { name: 'string' }, required: ['name'] }
const connectionIdPattern = new RegExp('^' + uuid + '$')

export type ProductionService = Resource & { scope: 'included' | 'excluded' | null; lifecycle: 'active' | 'retired' | null }
export const serviceSourceKey = (service: Resource) => sourceKey('resource', service.source_kind, 'api-type:' + productionType, productionType, service.unique_id)

export async function productionServices(env: Bindings) {
 return (await env.DB.prepare(`SELECT r.*,d.scope,d.lifecycle FROM resources r
  LEFT JOIN inventory_decisions d ON d.id=(SELECT i.id FROM inventory_decisions i
   WHERE i.source_key=json_array('resource',r.source_kind,'api-type:'||r.type,r.type,r.unique_id)
   ORDER BY i.revision DESC LIMIT 1)
  WHERE r.type=? AND r.source_ref=? AND r.removed_at IS NULL ORDER BY r.display_name,r.id`)
  .bind(productionType, ownerSource.ref).all<ProductionService>()).results
}

export async function addProductionService(env: Bindings, name: string, now: Date) {
 const uniqueId = crypto.randomUUID()
 const { results } = await upsertResources(env, productionType, serviceSchema, [{ uniqueId, displayName: name, attributes: { name } }], ownerSource, false, now)
 if (!results[0]?.id) throw new Refusal('The production service could not be recorded.', 503)
 return { id: results[0].id }
}

type MappingRevision = { id: string; subject: string; action: string; detail: string; reason: string; actor_name: string; at: string; revision: string }
type MonitorRef = { connection_id: string; monitor_id: string }
const mappingActions = "action IN ('inventory.monitor-mapped','inventory.monitor-unmapped') AND outcome='succeeded'"

export async function monitorMappings(env: Bindings, mode: 'current' | 'history') {
 const columns = 'id,subject,action,detail,reason,actor_name,at,revision'
 const query = mode === 'current' ? `SELECT ${columns} FROM (
  SELECT ${columns},ROW_NUMBER() OVER (PARTITION BY subject,detail ORDER BY CAST(revision AS INTEGER) DESC) AS rank
  FROM product_audit WHERE ${mappingActions}
 ) WHERE rank=1 AND action='inventory.monitor-mapped' ORDER BY at DESC,id`
 : `SELECT ${columns} FROM product_audit WHERE ${mappingActions}
  ORDER BY at DESC,CAST(revision AS INTEGER) DESC,id LIMIT 100`
 const rows = (await env.DB.prepare(query).all<MappingRevision>()).results
 return rows.map(({ subject, action, detail, ...row }) => ({
  ...row, service_id: subject.slice('production-service:'.length), mapped: action === 'inventory.monitor-mapped', ...JSON.parse(detail) as MonitorRef,
 }))
}

export type Mapping = Awaited<ReturnType<typeof monitorMappings>>[number]

export async function recordMonitoringMap(env: Bindings, actor: Actor, serviceId: string, input: Input, now: Date) {
 if (!await env.DB.prepare('SELECT id FROM resources WHERE id=? AND type=? AND source_ref=? AND removed_at IS NULL')
  .bind(serviceId, productionType, ownerSource.ref).first()) throw new Refusal('Production service not found.', 404)
 const action = oneOf(input, 'action', ['map', 'unmap'] as const), reason = text(input, 'reason', 500)
 const connection_id = text(input, 'connection_id', 36), monitor_id = text(input, 'monitor_id', 200)
 if (!connectionIdPattern.test(connection_id)) throw new Refusal('Choose an Uptime connection.')
 if (action === 'map') {
  const source = (await uptimeSources(env, now)).find(s => s.id === connection_id)
  if (!source?.monitors.some(m => m.id === monitor_id && isAvailabilityMonitor(m))) throw new Refusal('Choose an availability monitor from a current, successful Uptime read.')
 }
 const event = action === 'map' ? 'inventory.monitor-mapped' : 'inventory.monitor-unmapped'
 const subject = 'production-service:' + serviceId, detail = JSON.stringify({ connection_id, monitor_id })
 // One atomic append per change. The per-monitor revision preserves the
 // decision order even when archive restore reorders physical rows.
 const result = await env.DB.prepare(`WITH prior AS (
  SELECT action,revision FROM product_audit WHERE ${mappingActions} AND subject=? AND detail=?
  ORDER BY CAST(revision AS INTEGER) DESC LIMIT 1
 )
 INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at,reason,revision)
 SELECT ?,'owner',?,?,?,?,'succeeded',?,?,?,CAST(COALESCE((SELECT revision FROM prior),0)+1 AS TEXT)
 WHERE COALESCE((SELECT action FROM prior),'inventory.monitor-unmapped')!=?`)
  .bind(subject, detail, crypto.randomUUID(), actor.id, actor.name, event, subject, detail, now.toISOString(), reason, event).run()
 return { changed: !!result.meta.changes }
}
