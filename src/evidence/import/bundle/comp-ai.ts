import { Refusal } from '../../upload'
import type { Json } from '../base/types'
import { parseJson, pick, problem, type Spec } from './check'
import { classes } from './classes'
import { Rows } from './rows'

const history = 'test_history'
const exhibits = 'exhibits'
const MAX_RECORDS = 20_000
const manifestSpec: Spec = {
 organization: 's', organizationId: 's', exportedAt: 'd', tasksCount: 'i',
 totalAttachments: 'i', hasFailures: 'b', failedTasks: 'a', tasks: 'a',
}
const taskSpec: Spec = { id: 's', title: 's', automations: 'i', attachments: 'i' }
const failedTaskSpec: Spec = { taskId: 's', reason: 's' }
const automationSpec: Spec = {
 id: 's', name: 's', type: ['app_automation', 'custom_automation'],
 totalRuns: 'i', successfulRuns: 'i', failedRuns: 'i', latestRunAt: 'd?',
}
const runSpec: Spec = {
 id: 's', status: ['success', 'failed', 'running', 'pending', 'cancelled'],
 startedAt: 'd?', completedAt: 'd?', durationMs: 'i?', totalChecked: 'i',
 passedCount: 'i', failedCount: 'i', evaluationStatus: ['pass', 'fail', null], createdAt: 'd',
}
type Task = { id: string; title: string; automations: number; attachments: number }
type Manifest = {
 organization: string; organizationId: string; exportedAt: string; tasksCount: number
 totalAttachments: number; hasFailures: boolean; failedTasks: unknown[]; tasks: unknown[]
}
type Automation = { id: string; name: string; type: string; totalRuns: number; successfulRuns: number; failedRuns: number; latestRunAt: string | null; integrationName?: string }
type FileEntry = { path: string; relative: string }

const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,200}$/.test(id)
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const timestamp = (value: unknown) => typeof value === 'string' &&
 /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
 !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value
const nullableTime = (value: unknown) => value === null || timestamp(value)
// Comp AI uses the same slug function for the organization, tasks and automations.
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'export'
const missingMarker = new TextEncoder().encode('Attachment missing from storage.\nattachmentId: ')
const automationFile = /^(app|custom)-[a-z0-9-]+-[A-Za-z0-9_.-]{1,8}\.(pdf|json)$/

function readManifest(rows: Rows) {
 const paths = [...rows.files.keys()]
 const manifests = paths.filter(path => /^[^/]+\/manifest\.json$/.test(path))
 if (manifests.length !== 1) throw new Refusal('Choose one Comp AI Export All Evidence ZIP with an organization folder and manifest.json.')
 const path = manifests[0]
 const root = path.split('/')[0]
 const data = parseJson(path, rows.files.get(path)!)
 const invalid = problem(data, manifestSpec)
 if (invalid) throw new Refusal('Comp AI manifest: ' + invalid + '.')
 const manifest = data as Manifest
 if (!validId(manifest.organizationId) || root !== slug(manifest.organization) || !timestamp(manifest.exportedAt) ||
     manifest.tasksCount !== manifest.tasks.length || !count(manifest.totalAttachments) ||
     manifest.hasFailures !== (manifest.failedTasks.length > 0) || manifest.tasks.length + manifest.failedTasks.length > MAX_RECORDS) {
  throw new Refusal('The Comp AI manifest has inconsistent organization, date or task totals.')
 }
 if (paths.some(file => !file.startsWith(root + '/'))) {
  throw new Refusal('The Comp AI ZIP must contain files from just the organization named in its manifest.')
 }
 return { manifest, path, root }
}

function addExhibit(rows: Rows, task: Task, path: string, name: string, type: string) {
 const file = rows.bytes(path, name)
 if (!file || (!file.size && type !== 'task attachment')) {
  rows.refuse(exhibits, type, path, path, 'Expected file is missing or empty in the Comp AI ZIP.')
  return
 }
 rows.add(exhibits, type, path, path, { title: name, task_id: task.id, task_title: task.title }, 'admit', undefined, file)
}

function addRuns(rows: Rows, task: Task, path: string, relative: string) {
 let body: { automation?: unknown; runs?: unknown; exportedAt?: unknown } | null
 try { body = parseJson(path, rows.files.get(path)!) as typeof body } catch (error) {
  if (!(error instanceof Refusal)) throw error
  rows.refuse(history, 'automation file', path, path, 'Automation file is not valid UTF-8 JSON.')
  return
 }
 const invalid = problem(body?.automation, automationSpec)
 if (invalid || !Array.isArray(body?.runs) || !timestamp(body?.exportedAt)) {
  rows.refuse(history, 'automation file', path, path, 'Invalid Comp AI automation JSON' + (invalid ? ': ' + invalid : '') + '.')
  return
 }
 const automation = body.automation as Automation
 const prefix = automation.type === 'app_automation' ? 'app' : 'custom'
 if (!validId(automation.id) || relative !== prefix + '-' + slug(automation.name) + '-' + automation.id.slice(-8) + '.json' ||
     (automation.integrationName !== undefined && (typeof automation.integrationName !== 'string' || automation.integrationName.length > 20_000)) ||
     ![automation.totalRuns, automation.successfulRuns, automation.failedRuns].every(count) || !nullableTime(automation.latestRunAt)) {
  rows.refuse(history, 'automation file', path, path, 'Automation metadata does not match its Comp AI file name, counts or dates.')
  return
 }
 if (body.runs.length + 2 > MAX_RECORDS - rows.rows.length) throw new Refusal('At most 20,000 records per Comp AI ZIP.')
 const sourceId = task.id + '/' + automation.type + '/' + automation.id
 rows.add(history, 'automation', sourceId, path + '#/automation', {
  ...pick(body.automation as Record<string, unknown>, [...Object.keys(automationSpec), 'integrationName']) as Record<string, Json>,
  title: automation.name, task_id: task.id, task_title: task.title, json_exported_at: body.exportedAt as string,
 })
 addExhibit(rows, task, path, relative, 'automation raw JSON')
 if (automation.totalRuns !== body.runs.length) {
  rows.warnings.push('Comp AI automation ' + automation.id + ' lists ' + body.runs.length + ' runs in its JSON and reports ' + automation.totalRuns + '. Only listed runs are eligible.')
 }
 for (const [index, entry] of body.runs.entries()) {
  const pointer = path + '#/runs/' + index
  const invalidRun = problem(entry, runSpec)
  if (invalidRun) {
   rows.refuse(history, 'automation run', pointer, pointer, 'Run ' + (index + 1) + ': ' + invalidRun + '.')
   continue
  }
  const run = entry as Record<string, Json>
  if (!validId(run.id) || !timestamp(run.createdAt) || !nullableTime(run.startedAt) || !nullableTime(run.completedAt) ||
      ![run.totalChecked, run.passedCount, run.failedCount].every(count) || (run.durationMs !== null && !count(run.durationMs))) {
   rows.refuse(history, 'automation run', pointer, pointer, 'Run ' + (index + 1) + ' has an invalid id, date or count.')
   continue
  }
  rows.add(history, 'automation run', sourceId + '/' + run.id, pointer, {
   ...pick(run, Object.keys(runSpec)) as Record<string, Json>,
   task_id: task.id, task_title: task.title, automation_id: automation.id, automation_type: automation.type,
   title: automation.name, json_exported_at: body.exportedAt as string,
  })
 }
}

function retainUnsupportedFile(rows: Rows, path: string, name: string, reason: string) {
 rows.add(exhibits, 'unrecognized file', path, path, {}, 'unsupported', reason, rows.bytes(path, name))
}

function addTaskFiles(rows: Rows, task: Task, folder: string, files: FileEntry[], includesJson: boolean) {
 const summary = folder + '/00-summary.pdf'
 addExhibit(rows, task, summary, '00-summary.pdf', 'task summary PDF')
 let attachments = 0
 const reports = new Set<string>(), raw = new Set<string>()
 for (const { path, relative } of files) {
  if (relative === '00-summary.pdf') continue
  if (relative.startsWith('01-attachments/')) {
   const name = relative.slice('01-attachments/'.length)
   if (name && !name.includes('/')) {
    attachments++
    const bytes = rows.files.get(path)!
    if (name.startsWith('_MISSING_') && name.endsWith('.txt') && missingMarker.every((byte, i) => bytes[i] === byte)) {
     rows.refuse(exhibits, 'task attachment', path, path, 'Comp AI marked this attachment as missing. Inspect the retained ZIP.')
    } else {
     addExhibit(rows, task, path, name, 'task attachment')
    }
    continue
   }
  }
  if (!automationFile.test(relative)) {
   retainUnsupportedFile(rows, path, relative, 'This file is outside the supported Comp AI task layout and remains in the original ZIP.')
   continue
  }
  if (relative.endsWith('.pdf')) {
   reports.add(relative.slice(0, -4))
   addExhibit(rows, task, path, relative, 'automation report PDF')
  } else {
   raw.add(relative.slice(0, -5))
   addRuns(rows, task, path, relative)
  }
 }
 if (attachments !== task.attachments || reports.size !== task.automations || (includesJson && raw.size !== task.automations)) {
  rows.warnings.push('Task ' + task.id + ': found ' + attachments + ' attachment entries, ' + reports.size + ' automation reports and ' + raw.size + ' raw JSON files. The manifest lists ' + task.attachments + ' attachments and ' + task.automations + ' automations.')
 }
 if (includesJson && [...reports].some(report => !raw.has(report))) {
  rows.warnings.push('At least one automation report for task ' + task.id + ' has no matching raw JSON file.')
 }
 if ([...raw].some(file => !reports.has(file))) {
  rows.warnings.push('At least one raw JSON file for task ' + task.id + ' has no matching automation report.')
 }
}

export function parseCompAI(files: Map<string, Uint8Array>) {
 const rows = new Rows(files)
 const { manifest, path, root } = readManifest(rows)
 const folders = new Map<string, FileEntry[]>()
 for (const file of files.keys()) {
  if (file === path) continue
  const [, folder, ...parts] = file.split('/')
  const key = root + '/' + folder
  const entries = folders.get(key) ?? []
  entries.push({ path: file, relative: parts.join('/') })
  folders.set(key, entries)
 }
 const includesJson = [...folders.values()].some(entries => entries.some(({ relative }) => relative.endsWith('.json') && automationFile.test(relative)))
 const admittedFolders = new Set<string>()
 let expectedAttachments = 0
 for (const [index, entry] of manifest.tasks.entries()) {
  const pointer = path + '#/tasks/' + index
  const invalid = problem(entry, taskSpec)
  const task = entry as Task
  if (invalid || !validId(task.id) || !count(task.automations) || !count(task.attachments)) {
   rows.refuse(history, 'evidence task', pointer, pointer, 'Invalid Comp AI task id, title or counts.')
   continue
  }
  const folder = root + '/' + slug(task.title) + '-' + task.id.slice(-8)
  if (admittedFolders.has(folder) || rows.has(history, 'evidence task', task.id)) {
   rows.refuse(history, 'evidence task', pointer, pointer, 'Repeated Comp AI task id or export folder.')
   continue
  }
  admittedFolders.add(folder)
  expectedAttachments += task.attachments
  rows.add(history, 'evidence task', task.id, pointer, {
   title: task.title, organization_id: manifest.organizationId, organization: manifest.organization,
   automation_count: task.automations, attachment_count: task.attachments,
  })
  addTaskFiles(rows, task, folder, folders.get(folder) ?? [], includesJson)
 }
 for (const [index, entry] of manifest.failedTasks.entries()) {
  const pointer = path + '#/failedTasks/' + index
  const invalid = problem(entry, failedTaskSpec)
  const failed = entry as { taskId: string }
  rows.refuse(history, 'evidence task', pointer, pointer, invalid || !validId(failed.taskId) ? 'Invalid failed task entry in the Comp AI manifest.' : 'Comp AI reported that task ' + failed.taskId + ' failed to export. See manifest.json in the original ZIP for its reason.')
 }
 if (expectedAttachments !== manifest.totalAttachments) rows.warnings.push('The Comp AI manifest attachment total differs from the sum of its valid tasks.')
 if (manifest.hasFailures) rows.warnings.push('Comp AI reported an incomplete export. Review the refused tasks before approval.')
 for (const [folder, entries] of folders) {
  if (admittedFolders.has(folder)) continue
  for (const { path } of entries) retainUnsupportedFile(rows, path, path.split('/').at(-1)!, 'This file has no task in the Comp AI manifest and remains in the original ZIP.')
 }
 if (includesJson) rows.warnings.push('The original ZIP keeps full automation JSON. Admitted JSON is also downloadable under Original exhibits. Structured run records omit evaluationReason, logs, output, error and results.')
 if (rows.rows.length > MAX_RECORDS) throw new Refusal('At most 20,000 records per Comp AI ZIP.')
 for (const cls of classes) {
  if (cls.id === history && !includesJson) {
   rows.absent.push({ class: cls.id, what: 'Structured automation runs need the raw JSON export option', route: 'Enable Include raw JSON files in Comp AI and export again.' })
  } else if (cls.id !== history && cls.id !== exhibits) {
   rows.absent.push({ class: cls.id, what: 'Outside the scope of the Comp AI audit evidence ZIP', route: 'Use the manual route below.' })
  }
 }
 return { rows, exportedAt: manifest.exportedAt }
}
