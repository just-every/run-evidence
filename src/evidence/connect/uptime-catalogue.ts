import type { CatalogueEntry } from '../tests/catalogue'

export const availabilityTestId = 'uptime.availability'
export const uptimeAvailability: CatalogueEntry = {
 id: availabilityTestId,
 name: 'Production services have an enabled availability monitor',
 providers: ['uptime'],
 resourceType: 'uptime.service',
 evidenceClass: 'Availability monitoring',
 criteria: [{ attribute: 'availability_monitor_enabled', op: 'equals', value: true }],
 cadence: 'daily',
 category: 'cloud',
 severity: 'medium',
 controls: ['OPS-25'],
 configuration: true,
 remediation: {
  uptime: {
   console: 'In Uptime, enable an availability monitor for the service. Collect again in Evidence and map it in Inventory → Production services.',
   api: 'Read GET /api/v1/monitors with a monitoring:read key and check that the mapped monitor appears and its enabled field is true.',
   noTerraform: 'This self-hosted connector supplies no Terraform provider for Uptime monitors.',
  },
 },
}
