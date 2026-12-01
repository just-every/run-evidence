import { when } from '../format'
import { table } from '../program/view'
import { slab, stateChip } from '../ui'
import { escape } from '../view'
import type { onboardingChecklists } from './onboarding'

export function onboardingView(checklist: Awaited<ReturnType<typeof onboardingChecklists>>[number], name?: string) {
 const { id, source_system, upload_id, start_date, opened_at, completed, tasks } = checklist
 const anchor = escape('onboarding-' + id)
 const source = name ? `<a href="/app/populations/${encodeURIComponent(upload_id)}">${escape(source_system)}</a>` : escape(source_system)
 const heading = name ? `Day-one onboarding · ${escape(name)}` : 'Day-one onboarding'
 const rows = tasks.map(task => {
  const title = escape(task.title + ' · version ' + task.version)
  const href = task.kind === 'policy' ? `/me/assignments/${task.assignment_id}` : `/me/training/${task.course_id}?revision=${task.version}`
  const link = !name && !task.completed_at && ['pending', 'assigned'].includes(task.state)
  const result = task.completed_at ? [when(task.completed_at), task.score === null ? '' : `${task.score}%`, escape(task.provenance ?? '')].filter(Boolean).join(' · ') : '—'
  return [link ? `<a href="${escape(href)}">${title}</a>` : title, stateChip(task.completed_at ? 'completed' : task.state), when(task.due_date), result]
 })
 return slab(`<section aria-labelledby="${anchor}"><h2 id="${anchor}">${heading}</h2><p class="panel-intro">Start date ${when(start_date)} · Opened ${when(opened_at)} · Manual roster from ${source}</p>${tasks.length ? `<p>${completed} of ${tasks.length} tasks complete</p>${table(['Task', 'Status', 'Due', 'Evidence'], rows, 'Onboarding tasks')}` : '<p>No applicable policies or onboarding training were configured when this checklist opened.</p>'}</section>`)
}
