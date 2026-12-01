import { done, json, ownerRoutes, readInput, text, uuid, type Route } from '../door'
import { people } from '../program/people'
import { Refusal } from '../upload'
import { inventory, requireRecord, decide, group } from './storage'
import { compatibility } from './compatibility'
import { inventoryPage, detailPage, recordUrl } from './view'
import { scopeExport } from './export'
import { uptimeSources } from '../connect/uptime'
import { catalogueStatements } from '../tests/storage'
import { runForType } from '../tests/engine'
import { addProductionService, monitorMappings, productionServices, productionType, recordMonitoringMap } from './production'
import { productionServicesPage } from './production-view'

const both = (path: string) => new RegExp(`^/(?:app|api)/inventory${path}$`)
const production = '/production-services'
const productionPath = '/app/inventory' + production
const serviceIdPattern = new RegExp('^' + uuid + '$')
export function inventoryHandler(clock: () => Date) {
 const routes: Route[] = [
  { method: 'GET', pattern: both(''), run: async c => {
   const snapshot = await inventory(c.env, c.now)
   return c.isApi ? json({ ...snapshot, ...compatibility(snapshot) }) : inventoryPage(snapshot, c.actor.name)
  } },
  { method: 'GET', pattern: both('/record'), run: async c => {
   const snapshot = await inventory(c.env, c.now), record = requireRecord(snapshot, c.url.searchParams.get('source_key') ?? '')
   return c.isApi ? json({ record, canonical: snapshot.canonical.find(g => g.canonical_key === record.canonical_key), members: snapshot.records.filter(r => r.canonical_key === record.canonical_key) }) : detailPage(snapshot, record, await people(c.env), c.actor.name)
  } },
  { method: 'GET', pattern: both('/export'), run: async c => {
   const format = c.url.searchParams.get('format') ?? 'json'
   if (format !== 'json' && format !== 'csv') throw new Refusal('Choose JSON or CSV export.')
   return scopeExport(await inventory(c.env, c.now), format)
  } },
  { method: 'GET', pattern: both(production), run: async c => {
   const [services, sources, mappings, history] = await Promise.all([
    productionServices(c.env), uptimeSources(c.env, c.now), monitorMappings(c.env, 'current'), monitorMappings(c.env, 'history'),
   ])
   return c.isApi ? json({ services, sources, mappings, history }) : productionServicesPage(services, sources, mappings, history, c.actor.name)
  } },
  { method: 'POST', pattern: both(production), run: async c => {
   const name = text(await readInput(c.request), 'name', 200)
   const catalogue = await catalogueStatements(c.env, 'uptime', c.actor, c.now)
   if (catalogue.length) await c.env.DB.batch(catalogue)
   const created = await addProductionService(c.env, name, c.now)
   await runForType(c.env, productionType, c.now)
   return done(c, productionPath, created, 201)
  } },
  { method: 'POST', pattern: both(production + '/mappings'), run: async c => {
   const input = await readInput(c.request), service = text(input, 'service_id', 36)
   if (!serviceIdPattern.test(service)) throw new Refusal('Choose a production service.')
   if (typeof input.monitor_ref === 'string') {
    let ref: unknown
    try { ref = JSON.parse(input.monitor_ref) } catch { throw new Refusal('Choose one Uptime monitor.') }
    if (!Array.isArray(ref) || ref.length !== 2 || ref.some(v => typeof v !== 'string')) throw new Refusal('Choose one Uptime monitor.')
    input.connection_id = ref[0]
    input.monitor_id = ref[1]
   }
   const result = await recordMonitoringMap(c.env, c.actor, service, input, c.now)
   if (result.changed) await runForType(c.env, productionType, c.now)
   return done(c, productionPath, result, 201)
  } },
  { method: 'POST', pattern: both('/decisions'), run: async c => {
   const decision = await decide(c.env, c.actor, await readInput(c.request), c.now)
   if (JSON.parse(decision.source_key)[3] === productionType) await runForType(c.env, productionType, c.now)
   return done(c, recordUrl(decision.source_key), { decision }, 201)
  } },
  { method: 'POST', pattern: both('/groups'), run: async c => {
   const result = await group(c.env, c.actor, await readInput(c.request), c.now)
   return done(c, '/app/inventory', result, 201)
  } },
 ]
 return ownerRoutes(routes.map(route => ({...route,errorReturn:route.pattern.source.includes(production) ? productionPath : '/app/inventory'})), clock)
}
