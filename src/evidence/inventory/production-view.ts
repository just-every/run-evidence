import { isAvailabilityMonitor, type uptimeSources } from '../connect/uptime'
import { when } from '../format'
import { options, table } from '../program/view'
import type { availabilityCoverage } from '../tests/engine'
import { slab, stateChip } from '../ui'
import { escape, page } from '../view'
import { serviceSourceKey, type Mapping, type ProductionService } from './production'
import { recordUrl } from './view'

const path = '/app/inventory/production-services'
type Coverage = Awaited<ReturnType<typeof availabilityCoverage>>
const label = { pass: 'Covered', fail: 'Gap', unknown: 'Unknown', 'not applicable': 'Out of scope' }

export function monitoringReadiness(coverage: Coverage) {
 const rows = coverage.filter(row => row.result !== 'not applicable')
 return slab(`<section aria-labelledby="availability-title"><h2 id="availability-title">Production availability coverage</h2>
 <p><a href="${path}">Manage production services and monitor mappings</a></p>
 ${rows.length ? table(['In-scope service', 'Coverage', 'Finding'], rows.map(row => [
  escape(row.name), stateChip(row.result, label[row.result]), escape(row.reason),
 ]), 'Production availability coverage') : '<p>No in-scope production services recorded.</p>'}</section>`)
}

export function productionServicesPage(services: ProductionService[], sources: Awaited<ReturnType<typeof uptimeSources>>, mappings: Mapping[], revisions: Mapping[], owner: string) {
 const sourceNames = new Map(sources.map(s => [s.id, s.label]))
 const serviceNames = new Map(services.map(s => [s.id, s.display_name]))
 const monitors = sources.flatMap(source => source.monitors.filter(isAvailabilityMonitor).map(monitor => ({
  connection_id: source.id, monitor_id: monitor.id, label: `${source.label} · ${monitor.name}${monitor.enabled ? '' : ' (disabled)'}`,
 })))
 const monitorLabel = (mapping: Mapping) => monitors.find(m => m.connection_id === mapping.connection_id && m.monitor_id === mapping.monitor_id)?.label ??
  `${sourceNames.get(mapping.connection_id) ?? 'Uptime'} · ${mapping.monitor_id}`
 const service = slab(`<section><h2>Service inventory</h2>
 <form method="post" action="${path}"><label>Production service name<input name="name" maxlength="200" required></label><button>Add service</button></form>
 ${table(['Service', 'Scope', 'Lifecycle'], services.map(s => [
  `<a href="${escape(recordUrl(serviceSourceKey(s)))}">${escape(s.display_name)}</a>`, stateChip(s.scope ?? 'included'), stateChip(s.lifecycle ?? 'active'),
 ]), 'Production services')}</section>`)
 const assign = slab(`<section><h2>Map an availability monitor</h2><p><a href="/app/connections#uptime-title">Connect Uptime and collect monitors</a> to make them available here.</p>
 ${services.length && monitors.length ? `<form method="post" action="${path}/mappings">
 <label>Production service<select name="service_id">${options(services.map(s => [s.id, s.display_name]))}</select></label>
 <label>Uptime monitor<select name="monitor_ref">${options(monitors.map(m => [JSON.stringify([m.connection_id, m.monitor_id]), m.label]))}</select></label>
 <input type="hidden" name="action" value="map">
 <label>Reason<input name="reason" required maxlength="500"></label><button>Map monitor</button></form>` : '<p>Add a production service and collect readable availability monitors to make a mapping.</p>'}
 </section>`)
 const mapped = slab(`<section><h2>Current mappings</h2>
 ${table(['Production service', 'Uptime monitor', 'Change'], mappings.map(m => [
  escape(serviceNames.get(m.service_id) ?? 'Production service'), escape(monitorLabel(m)),
  `<form method="post" action="${path}/mappings">
   <input type="hidden" name="service_id" value="${escape(m.service_id)}"><input type="hidden" name="action" value="unmap">
   <input type="hidden" name="connection_id" value="${escape(m.connection_id)}"><input type="hidden" name="monitor_id" value="${escape(m.monitor_id)}">
   <label>Reason<input name="reason" required maxlength="500"></label><button class="button-secondary">Remove mapping</button></form>`,
 ]), 'Current monitor mappings')}</section>`)
 const history = slab(`<section><h2>Recent mapping history</h2>
 ${table(['Service', 'Monitor', 'Decision', 'Reason', 'Owner', 'Recorded'], revisions.map(m => [
  escape(serviceNames.get(m.service_id) ?? 'Production service'), escape(monitorLabel(m)), m.mapped ? 'Mapped' : 'Removed', escape(m.reason), escape(m.actor_name), when(m.at),
 ]), 'Monitor mapping history')}</section>`)
 return page('Production services', `<p><a href="/app/inventory">Back to Inventory</a></p><div class="app-columns">${service}${assign}</div>${mapped}${history}`, 200, { owner, active: 'connections' })
}
