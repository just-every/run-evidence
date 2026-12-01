import type { Bindings } from '../../auth.server'
import type { Actor } from '../door'
import { onboardingPolicies } from '../attest/storage'
import { local, settings } from '../followup/settings'
import { onboardingTraining } from '../training/storage'
import { course } from '../training/courses'
import { rosterStarts } from './storage'

type RosterStart = Awaited<ReturnType<typeof rosterStarts>>[number]
type Training = Awaited<ReturnType<typeof onboardingTraining>>

async function dueRosterStarts(env: Bindings, now: Date) {
 const timezone = (await settings(env)).timezone, today = local(now, timezone).date, at = now.toISOString()
 const hires = (await rosterStarts(env, true)).filter(r => r.start_date <= today && r.decided_at <= at
  && (!r.termination_date || r.termination_date > today))
 return { hires, today, timezone }
}

async function openChecklist(env: Bindings, hire: RosterStart, today: string, now: Date, training: Training, owner?: Actor) {
 const id = crypto.randomUUID(), at = now.toISOString()
 const [result] = await env.DB.batch([
  env.DB.prepare(`
   INSERT INTO onboarding_checklists(id,person_id,population_row_id,start_date,opened_at)
   SELECT ?,m.person_id,m.row_id,?,?
   FROM population_matches m JOIN population_rows r ON r.id=m.row_id JOIN population_uploads u ON u.id=r.upload_id
   WHERE m.row_id=? AND m.person_id=? AND m.state='approved' AND m.decided_at=?
     AND NOT EXISTS(SELECT 1 FROM people_departures d WHERE d.person_id=m.person_id)
     AND u.id=(SELECT id FROM population_uploads WHERE kind='roster' AND source_system=u.source_system ORDER BY uploaded_at DESC,rowid DESC LIMIT 1)
   ON CONFLICT DO NOTHING
  `).bind(id, hire.start_date, at, hire.row_id, hire.person_id, hire.decided_at),
  ...onboardingPolicies(env, id, hire.start_date, today, now),
  ...training(id, hire.person_id, hire, hire.start_date, now),
  env.DB.prepare(`
   INSERT INTO product_audit(id,actor_kind,actor_id,actor_name,action,subject,outcome,detail,at)
   SELECT ?,?,?,?,'onboarding.opened',?,'succeeded',?,?
   WHERE EXISTS(SELECT 1 FROM onboarding_checklists WHERE id=?)
  `).bind(crypto.randomUUID(), owner ? 'owner' : 'system', owner?.id ?? 'onboarding', owner?.name ?? 'Day-one onboarding',
   'person:' + hire.person_id, `${owner ? 'Owner opened a missed checklist for' : 'Scheduled checklist for'} manual roster start date ${hire.start_date}`, at, id),
 ])
 return result.meta.changes ? id : null
}

export async function openOnboarding(env: Bindings, now: Date) {
 const { hires, today, timezone } = await dueRosterStarts(env, now)
 const scheduled = hires.filter(r => r.start_date >= local(new Date(r.decided_at), timezone).date)
 if (!scheduled.length) return 0
 const training = await onboardingTraining(env)
 let opened = 0
 for (const hire of scheduled) {
  if (await openChecklist(env, hire, today, now, training)) opened++
 }
 return opened
}

export async function missedOnboarding(env: Bindings, now: Date) {
 const { hires, today } = await dueRosterStarts(env, now)
 return { hires: hires.filter(hire => hire.start_date < today), today }
}

export async function openMissedOnboarding(env: Bindings, owner: Actor, rowId: string, now: Date) {
 const { hires, today } = await missedOnboarding(env, now)
 const hire = hires.find(row => row.row_id === rowId)
 if (!hire) return null
 return openChecklist(env, hire, today, now, await onboardingTraining(env), owner)
}

type Checklist = { id: string; person_id: string; start_date: string; opened_at: string; upload_id: string; source_system: string }
type Task = { checklist_id: string; kind: 'policy' | 'training'; assignment_id: string; title: string; version: number; due_date: string; state: string; completed_at: string | null; score: number | null; course_id: string | null; provenance: string | null }

export async function onboardingChecklists(env: Bindings, person: string | null = null) {
 const [checklists, tasks] = await env.DB.batch([
  env.DB.prepare(`
   SELECT o.id,o.person_id,o.start_date,o.opened_at,u.id AS upload_id,u.source_system
   FROM onboarding_checklists o JOIN population_rows r ON r.id=o.population_row_id JOIN population_uploads u ON u.id=r.upload_id
   WHERE (? IS NULL OR o.person_id=?) ORDER BY o.start_date DESC,o.id
  `).bind(person, person),
  env.DB.prepare(`
   WITH selected AS (SELECT id FROM onboarding_checklists WHERE ? IS NULL OR person_id=?)
   SELECT t.checklist_id,'policy' AS kind,a.id AS assignment_id,p.title,v.version,a.due_date,
    CASE WHEN k.acknowledged_at IS NOT NULL THEN 'completed' WHEN a.state='acknowledged' THEN 'evidence unavailable' ELSE a.state END AS state,
    k.acknowledged_at AS completed_at,NULL AS score,NULL AS course_id,NULL AS provenance
   FROM selected o JOIN onboarding_tasks t ON t.checklist_id=o.id
   JOIN policy_assignments original ON original.id=t.policy_assignment_id
   JOIN policy_assignments a ON a.id=COALESCE((
    SELECT candidate.id FROM policy_assignments candidate
    LEFT JOIN policy_acknowledgments receipt ON receipt.assignment_id=candidate.id
    JOIN policy_revisions revision ON revision.id=candidate.revision_id
    JOIN policy_revisions initial ON initial.id=original.revision_id
    WHERE candidate.person_id=original.person_id AND candidate.policy_id=original.policy_id AND revision.version>=initial.version
    ORDER BY (receipt.id IS NOT NULL) DESC,revision.version DESC LIMIT 1
   ),original.id)
   JOIN policies p ON p.id=a.policy_id JOIN policy_revisions v ON v.id=a.revision_id
   LEFT JOIN policy_acknowledgments k ON k.assignment_id=a.id
   UNION ALL
   SELECT t.checklist_id,'training',a.id,c.name,a.revision,a.due_date,
    CASE WHEN a.state='completed' AND cpl.id IS NULL THEN 'evidence unavailable' ELSE a.state END,
    cpl.completed_at,cpl.score,a.course_id,cpl.provenance
   FROM selected o JOIN onboarding_tasks t ON t.checklist_id=o.id JOIN training_assignments a ON a.id=t.training_assignment_id
   JOIN training_campaigns c ON c.id=a.campaign_id
   LEFT JOIN training_completions cpl ON cpl.id=a.completion_id AND cpl.person_id=a.person_id AND cpl.course_id=a.course_id
   ORDER BY kind,title,assignment_id
  `).bind(person, person),
 ])
 const byChecklist = new Map<string, Task[]>()
 for (const task of tasks.results as Task[]) {
  const list = byChecklist.get(task.checklist_id) ?? []
  list.push(task.course_id ? { ...task, title: course(task.course_id, task.version)?.title ?? task.title } : task)
  byChecklist.set(task.checklist_id, list)
 }
 return (checklists.results as Checklist[]).map(row => {
  const tasks = byChecklist.get(row.id) ?? []
  return { ...row, provenance: 'manually-asserted', tasks, completed: tasks.filter(t => t.completed_at !== null).length }
 })
}
