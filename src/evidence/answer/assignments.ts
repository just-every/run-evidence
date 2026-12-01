import type { Bindings } from '../../auth.server'
import { auditStatement, text, type Actor, type Input } from '../door'
import { day, validDate } from '../model'
import { Refusal } from '../upload'
import { requirePerson } from '../program/people'
import { type Question } from './format'
import { type Answer, type Draft } from './storage'

interface Assignment {
 id: string
 questionnaire_id: string
 question_id: string
 draft_id: string
 person_id: string
 due_date: string
 assigned_at: string
 response: string | null
 submitted_at: string | null
}

const status = (assignment: Pick<Assignment, 'submitted_at' | 'due_date'>, now: Date) =>
 assignment.submitted_at ? 'submitted for review' : assignment.due_date < day(now) ? 'overdue' : 'pending'

export const latestQuestionnaireDraft = (env: Bindings, questionnaireId: string) =>
 env.DB.prepare('SELECT * FROM questionnaire_drafts WHERE questionnaire_id=? ORDER BY revision DESC LIMIT 1').bind(questionnaireId).first<Draft>()

export async function ownerAssignments(env: Bindings, questionnaireId: string, now: Date) {
 const { results } = await env.DB.prepare(`
  SELECT a.*,p.name AS person_name,d.departed_at
  FROM questionnaire_assignments a JOIN people p ON p.id=a.person_id
  LEFT JOIN people_departures d ON d.person_id=p.id
  WHERE a.questionnaire_id=? ORDER BY p.name,p.id,a.due_date,a.question_id
 `).bind(questionnaireId).all<Assignment & { person_name: string; departed_at: string | null }>()
 return results.map(a => ({ ...a, status: a.departed_at && !a.submitted_at ? 'owner left' : status(a, now) }))
}

export async function assignQuestion(env: Bindings, questionnaireId: string, input: Input, actor: Actor, now: Date) {
 const assignee = await requirePerson(env, input.person_id, 'teammate')
 if (!['employee', 'contractor'].includes(assignee.kind) ||
     await env.DB.prepare('SELECT 1 FROM people_departures WHERE person_id=?').bind(assignee.id).first()) {
  throw new Refusal('Choose an active employee or contractor from People.')
 }
 const due = input.due_date
 if (!validDate(due) || due < day(now)) throw new Refusal('Choose a due date today or later (UTC).')
 const draft = await latestQuestionnaireDraft(env, questionnaireId)
 const answer = draft && (JSON.parse(draft.snapshot_json).answers as Answer[]).find(a => a.id === input.question_id)
 if (!draft || !answer || answer.state === 'cited') throw new Refusal('Choose a flagged question from the latest draft.', 409)
 const id = crypto.randomUUID(), previous = typeof input.assignment_id === 'string' ? input.assignment_id : ''
 const [saved] = await env.DB.batch([
  env.DB.prepare(`
   INSERT INTO questionnaire_assignments (id,questionnaire_id,question_id,draft_id,person_id,due_date,assigned_at)
   SELECT ?,?,?,?,?,?,?
   WHERE NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=?)
     AND ?=(SELECT id FROM questionnaire_drafts WHERE questionnaire_id=? ORDER BY revision DESC LIMIT 1)
     AND COALESCE((SELECT id FROM questionnaire_assignments WHERE questionnaire_id=? AND question_id=?),'')=?
   ON CONFLICT(questionnaire_id,question_id) DO UPDATE SET id=excluded.id,draft_id=excluded.draft_id,
     person_id=excluded.person_id,due_date=excluded.due_date,assigned_at=excluded.assigned_at
   WHERE questionnaire_assignments.submitted_at IS NULL
  `).bind(id, questionnaireId, answer.id, draft.id, assignee.id, due, now.toISOString(),
    assignee.id, draft.id, questionnaireId, questionnaireId, answer.id, previous),
  auditStatement(env, actor, 'questionnaire.assigned', 'questionnaire:' + questionnaireId, now, 'succeeded',
   'Assignment ' + id + ' for ' + assignee.id + ', due ' + due, { revision: draft.snapshot_hash, ifChanged: true }),
 ])
 if (!saved.meta.changes) throw new Refusal('The draft or assignment changed. Reload the questionnaire to review it.', 409)
 return { id, question_id: answer.id, person_id: assignee.id, due_date: due }
}

export async function memberAssignments(env: Bindings, personId: string, now: Date, id?: string) {
 const query = env.DB.prepare(`
  SELECT a.id,a.due_date,a.response,a.submitted_at,q.name AS questionnaire,j.value AS question_json
  FROM questionnaire_assignments a JOIN questionnaires q ON q.id=a.questionnaire_id
  JOIN json_each(q.questions_json) j ON json_extract(j.value,'$.id')=a.question_id
  WHERE a.person_id=? ${id ? 'AND a.id=?' : ''}
  ORDER BY a.submitted_at IS NOT NULL,a.due_date,q.name,j.key
 `).bind(personId, ...(id ? [id] : []))
 const { results } = await query.all<Pick<Assignment, 'id' | 'due_date' | 'response' | 'submitted_at'> & { questionnaire: string; question_json: string }>()
 return results.map(({ question_json, ...a }) => {
  const { id, question, section, format } = JSON.parse(question_json) as Question
  return { ...a, question_id: id, question, section, format, status: status(a, now) }
 })
}

export async function submitAssignedAnswer(env: Bindings, personId: string, id: string, input: Input, now: Date) {
 const [assignment] = await memberAssignments(env, personId, now, id)
 if (!assignment) throw new Refusal('Question assignment not found.', 404)
 const response = text(input, 'response', 10000)
 if (response.includes('\0')) throw new Refusal('Enter a text response.')
 const saved = await env.DB.prepare(`
  UPDATE questionnaire_assignments SET response=?,submitted_at=?
  WHERE id=? AND person_id=? AND submitted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM people_departures WHERE person_id=?)
 `).bind(response, now.toISOString(), id, personId, personId).run()
 if (!saved.meta.changes) throw new Refusal('The assignment has changed or already has a response.', 409)
 return { submitted: true }
}
