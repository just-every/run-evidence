import { when } from '../format'
import { table } from '../program/view'
import { slab, stateChip } from '../ui'
import { escape } from '../view'
import type { Person } from '../program/people'
import type { Answer } from './storage'
import type { Question } from './format'
import type { ownerAssignments } from './assignments'

type OwnerAssignment = Awaited<ReturnType<typeof ownerAssignments>>[number]

export function questionnaireAssignmentsView(
 base: string, questions: Question[], draftId: string | undefined, answers: Answer[],
 assignments: OwnerAssignment[], teammates: Person[], today: string,
) {
 const byId = new Map(questions.map(q => [q.id, q]))
 const assigned = new Set(assignments.map(a => a.question_id))
 const flagged = new Set(answers.filter(a => a.state !== 'cited').map(a => a.id))
 const available = questions.filter(q => flagged.has(q.id) && !assigned.has(q.id))
 const formFields = (personId = '', due = '') => `
  <label>Teammate<select name="person_id" required><option value="">Choose a teammate</option>${teammates.map(p => `<option value="${escape(p.id)}"${p.id === personId ? ' selected' : ''}>${escape(p.name)} (${escape(p.email)})</option>`).join('')}</select></label>
  <label>Due date (UTC)<input type="date" name="due_date" min="${today}" value="${due}" required></label>`
 const groups = new Map<string, OwnerAssignment[]>()
 for (const a of assignments) {
  const group = groups.get(a.person_id) ?? []
  group.push(a)
  groups.set(a.person_id, group)
 }
 const progress = [...groups.values()].map(group => {
  const submitted = group.filter(a => a.submitted_at).length
  const overdue = group.filter(a => a.status === 'overdue').length
  return `<li>${escape(group[0].person_name)} · ${submitted} of ${group.length} submitted · ${overdue} overdue</li>`
 }).join('')
 const rows = assignments.map(a => {
  const q = byId.get(a.question_id)!
  const review = a.submitted_at && draftId ? `<a href="${base}/drafts/${draftId}?question=${encodeURIComponent(q.id)}#revise-answer">Review response for ${escape(q.id)}</a>` : ''
  const reassign = !a.submitted_at && flagged.has(q.id) && teammates.length ? `
   <details><summary>Change assignment for ${escape(q.id)}</summary><form method="post" action="${base}/assignments">
   <input type="hidden" name="question_id" value="${escape(q.id)}"><input type="hidden" name="assignment_id" value="${a.id}">
   ${formFields(a.person_id, a.due_date < today ? '' : a.due_date)}<button>Save assignment</button></form></details>` : ''
  return [`<span id="assignment-${escape(a.id)}">${escape(`${q.id} · ${q.question}`)}</span>`, escape(a.person_name), when(a.due_date), stateChip(a.status), review + reassign]
 })
 return slab(`<section aria-labelledby="questionnaire-assignments"><h2 id="questionnaire-assignments">Question assignments</h2>
 ${progress ? `<ul>${progress}</ul>${table(['Question', 'Teammate', 'Due', 'Status', 'Actions'], rows, 'Question assignments')}` : '<p>No questions assigned.</p>'}
 ${available.length && teammates.length ? `<form method="post" action="${base}/assignments">
  <label>Flagged question<select name="question_id" required><option value="">Choose a question</option>${available.map(q => `<option value="${escape(q.id)}">${escape(`${q.id} · ${q.question}`)}</option>`).join('')}</select></label>
  ${formFields()}<button>Assign question</button></form>` : draftId ? (available.length ? '<p>Add an active teammate in People to assign a question.</p>' : '') : '<p>Generate a draft to identify questions to assign.</p>'}</section>`)
}
