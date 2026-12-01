import { zip } from '../drata/fixture.mjs'

const root = 'atelier'
const task = { id: 'task_b38d1acf', title: 'Annual review', automations: 1, attachments: 2 }
const folder = root + '/annual-review-b38d1acf'
export const reportName = 'Access: Cafe\u0301 #3 (100%).txt'

export function compAIPdfOnly({ traversal = false, unpairedJson = false } = {}) {
 const manifest = {
  organization: 'Atelier', organizationId: 'org_atelier', exportedAt: '2026-10-10T12:00:00.000Z',
  tasksCount: 1, totalAttachments: 2, hasFailures: false, failedTasks: [], tasks: [task],
 }
 const entries = [
  [root + '/manifest.json', JSON.stringify(manifest)],
  [folder + '/00-summary.pdf', '%PDF-1.4\n% Synthetic task summary\n%%EOF\n'],
  [folder + '/custom-review-a7dc13eb.pdf', '%PDF-1.4\n% Synthetic automation report\n%%EOF\n'],
  [folder + '/01-attachments/' + (traversal ? '../' : '') + reportName, 'Signed review'],
  [folder + '/01-attachments/empty.txt', ''],
  [folder + '/unexpected.txt', 'Retained in original ZIP'],
 ]
 if (unpairedJson) entries.push([folder + '/custom-unpaired-3be9018f.json', JSON.stringify({
  automation: { id: 'automation_3be9018f', name: 'Unpaired', type: 'custom_automation', totalRuns: 0, successfulRuns: 0, failedRuns: 0, latestRunAt: null },
  runs: [],
  exportedAt: manifest.exportedAt,
 })])
 return zip(entries, { deflate: true })
}
