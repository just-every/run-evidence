// Lattice Orchard is entirely synthetic. JSON members follow the published
// Manage Vanta API response schemas. The ZIP is Evidence's transport for
// unchanged API responses and downloaded media, not a Vanta-generated ZIP.
import { zip } from '../drata/fixture.mjs'

const date = '2026-08-22T09:14:00-07:00'
const end = '2026-10-29T18:03:00+05:30'
const id = (prefix, index) => prefix + String(index).padStart(3, '0')
const names = ['Amélie Dvořák', '許 曉晴', 'João Nascimento', 'Nadia García', 'Mina Park', 'Samira Haddad', 'Tomasz Nowak']
const name = i => names[(i - 1) % names.length] + (i <= names.length ? '' : ' ' + i)
const email = i => 'orchard-' + i + '@example.com'
const integration = { type: 'INTEGRATION', integrationId: 'gsuiteadmin', resourceId: 'orchard-identity' }
const task = taskType => ({ taskType, status: 'NONE', dueDate: null, completionDate: null, disabled: null })
const person = (i, overrides = {}) => ({
 id: id('p-', i), userId: i <= 72 ? id('u-', i) : null, emailAddress: email(i),
 employment: { status: i === 7 || i > 82 ? 'FORMER' : i === 82 ? 'ON_LEAVE' : 'CURRENT', startDate: date, endDate: i === 7 || i > 82 ? end : null, jobTitle: i % 2 ? 'Operations engineer' : 'Support lead' },
 name: { display: name(i), first: name(i).split(' ')[0], last: name(i).split(' ').slice(1).join(' ') },
 leaveInfo: i === 82 ? { startDate: date, endDate: null } : null,
 groupIds: i % 2 ? ['g-ops'] : ['g-support'],
 sources: { emailAddress: integration, employment: { startDate: integration, endDate: integration } },
 tasksSummary: { status: 'NONE', dueDate: null, completionDate: null, details: {
  completeTrainings: { ...task('COMPLETE_TRAININGS'), incompleteTrainings: [], completedTrainings: [] },
  acceptPolicies: { ...task('ACCEPT_POLICIES'), unacceptedPolicies: [], acceptedPolicies: [] },
  completeCustomTasks: { ...task('COMPLETE_CUSTOM_TASKS'), incompleteCustomTasks: [], completedCustomTasks: [] },
  completeOffboardingCustomTasks: { ...task('COMPLETE_OFFBOARDING_CUSTOM_TASKS'), incompleteCustomOffboardingTasks: [], completedCustomOffboardingTasks: [] },
  installDeviceMonitoring: task('INSTALL_DEVICE_MONITORING'),
  completeBackgroundChecks: task('COMPLETE_BACKGROUND_CHECKS'),
 } },
 ...overrides,
})
const control = i => ({
 id: id('c-', i), externalId: id('OPS-', i), name: i === 1 ? 'Quarterly accès review — 東京 🗝️' : 'Operations control ' + i,
 description: i === 1 ? 'Retain the reviewer’s original notes.\nÉquipe Sûreté, 東京.\n'.repeat(140) : 'Record review history.',
 source: 'Custom', domains: ['ACCESS_CONTROL'], owner: { id: 'u-002', displayName: name(2), emailAddress: email(2) },
 customFields: [{ label: 'Region', value: 'Québec / 東京' }], creationDate: date, modificationDate: end,
 implementationDetails: 'Manual review <before> approval.\nRetain named proof.',
})
const document = i => ({
 id: id('d-', i), ownerId: 'u-002', category: 'Information Security', description: 'Review history for ' + i,
 isSensitive: i === 1, title: i === 1 ? 'Décisions de révision — 東京' : 'Review record ' + i,
 uploadStatus: 'OK', uploadStatusDate: end, url: 'https://vanta.example.com/documents/' + id('d-', i),
})
const upload = (i, deleted = false) => ({
 id: deleted ? 'f-deleted' : id('f-', i), fileName: i === 1 ? 'révision–東京.txt' : 'review-' + i + '.txt',
 title: 'Review file ' + i, description: 'Original signed-off notes', mimeType: 'text/plain', uploadedBy: { type: 'USER', id: 'u-002' },
 creationDate: date, updatedDate: end, deletionDate: deleted ? end : null, effectiveDate: '2026-09-01T00:00:00.000Z',
 url: 'https://vanta.example.com/documents/' + id('d-', i) + '/uploads/' + id('f-', i),
})
const subscriber = i => ({
 id: id('s-', i), email: 'customer-' + i + '@example.com', isEmailVerified: i !== 10,
 creationDate: date, customerTrustAccountId: i % 2 ? 'acct-orchard' : null,
 groups: i % 2 ? [{ id: 'g-safety', name: 'Sécurité клиентов' }] : [],
})
const range = (count, make) => Array.from({ length: count }, (_, i) => make(i + 1))
const page = (data, index, last, totalCount) => JSON.stringify({ results: { data, ...(totalCount ? { totalCount } : {}), pageInfo: {
 hasNextPage: index < last, hasPreviousPage: index > 1,
 startCursor: data.length ? 'start-' + index : null, endCursor: data.length ? 'end-' + index : null,
} } })
export function orchardFiles() {
 const entries = new Map()
 const pages = (path, records, size = 30) => {
  const count = Math.ceil(records.length / size)
  for (let i = 0; i < count; i++) entries.set('vanta/' + path + '/page-' + (i + 1) + '.json', page(records.slice(i * size, (i + 1) * size), i + 1, count, path.startsWith('controls') ? records.length : undefined))
 }
 pages('people', [...range(84, person), person(85, { emailAddress: 'ORCHARD-2@example.com', employment: { status: 'CURRENT', jobTitle: 'Contract reviewer', startDate: date, endDate: null } }), person(5)])
 pages('users', range(72, i => ({ id: id('u-', i), email: email(i), displayName: name(i), isActive: true })))
 pages('controls', range(15, control))
 pages('controls/deactivated', [16, 17].map(i => ({ ...control(i), deactivationReason: 'Superseded in October',
  frameworks: [{ id: 'soc2', displayName: 'SOC 2', shorthandName: 'SOC 2', sections: ['CC6.1'] }],
 })))
 pages('documents', range(8, document))
 pages('documents/d-001/controls', [control(1)])
 for (const i of range(8, i => i)) {
  const doc = id('d-', i)
  pages('documents/' + doc + '/uploads', i === 1 ? [upload(i), upload(i, true)] : [upload(i)])
  if (i !== 8) entries.set('vanta/documents/' + doc + '/files/' + id('f-', i), 'Orchard review ' + i + ': décisió, 東京\r\n')
 }
 pages('documents/d-001/links', [{ id: 'l-001', creationDate: date, effectiveDate: null, title: 'Restricted workspace link', url: 'https://records.example.com/reviews/quarterly', description: 'Archived external original' }])
 pages('trust-centers/orchard/subscribers', range(12, subscriber), 6)
 entries.set('export-info.json', JSON.stringify({ exported_at: '2026-11-30T22:15:00-05:00' }))
 return entries
}
export const orchardZip = () => zip([...orchardFiles()])
