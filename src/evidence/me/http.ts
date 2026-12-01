import { onboardingChecklists } from '../population/onboarding'
import { onboardingView } from '../population/onboarding-view'
import { problem } from '../problem'
import { operatorAuth, runtimeBindings, type Bindings } from '../../auth.server'
import { when } from '../format'
import { Refusal } from '../upload'
import { readInput } from '../door'
import { headers, page, escape } from '../view'
import { slab, stateChip } from '../ui'
import { table } from '../program/view'
import { acknowledge } from '../attest/storage'
import { decide as decideAccess } from '../access/storage'
import { assignedCourse, attempt } from '../training/storage'
import { course } from '../training/courses'
import { policyMarkdown } from '../policy/markdown'
import { memberAssignments, submitAssignedAnswer } from '../answer/assignments'
// Match the signed-in teammate to People by email before reading or changing their own tasks.
export function memberHandler(clock: () => Date) {
 return async (request: Request, original: Bindings): Promise<Response | null> => {
  const url = new URL(request.url)
  if (!/^\/(?:api\/)?me(?:\/|$)/.test(url.pathname)) return null
  const env = runtimeBindings(original), isApi = url.pathname.startsWith('/api/')
  const json = (data: unknown, status = 200): Response | Promise<Response> => !isApi && status >= 400 ? problem((data as { error: string }).error, status, '/me', true) : Response.json(data, { status, headers })
  if (url.origin !== env.AUTH_ORIGIN || (request.headers.has('host') && request.headers.get('host')?.toLowerCase() !== url.host.toLowerCase())) return json({ error: 'Invalid host.' }, 403)
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (request.headers.has('origin') && request.headers.get('origin') !== env.AUTH_ORIGIN) || (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') !== env.AUTH_ORIGIN)) return json({ error: 'Same-origin request required.' }, 403)
  const session = await operatorAuth(env).getSession(request)
  if (!session) return isApi ? json({ error: 'Sign-in required.' }, 401) : page('Sign in', '<p><a href="/signin?returnTo=%2Fme">Sign in to see your compliance tasks</a></p>', 401, { member: true })
  const person = await env.DB.prepare('SELECT p.id,p.name,p.email,(SELECT departed_at FROM people_departures d WHERE d.person_id=p.id) AS departed_at FROM people p WHERE p.email=?').bind(session.operator.email.toLowerCase()).first<{ id: string; name: string; email: string; departed_at: string | null }>()
  if (!person || person.departed_at) return isApi ? json({ error: 'No compliance tasks for this account.' }, 403) : page('No tasks', '<p>Your sign-in is not linked to a person in this workspace, or your access has ended.</p>', 403, { member: true })
  const now = clock()
  try {
   const training = /^\/(?:api\/)?me\/training\/([a-z-]{3,40})(\/attempts)?$/.exec(url.pathname)
   if (training && training[2] && request.method === 'POST') { const result = await attempt(env, { id: person.id, email: session.operator.email }, training[1], await readInput(request), now); return isApi ? json(result, 201) : page(result.passed ? 'Passed' : 'Not passed yet', `<p role="status">You scored ${result.score}% (${result.correct} of ${result.total}). ${result.passed ? 'Your completion is recorded.' : 'Review the lessons and try again; every attempt is kept.'}</p><p><a href="/me">Back to my tasks</a></p>`, 200, { member: true, owner: person.name }) }
   if (training && request.method === 'GET') {
    const c = await assignedCourse(env, person.id, training[1], url.searchParams.get('revision') ?? undefined, true)
    if (isApi) return json({ id: c.id, title: c.title, revision: c.revision, lessons: c.lessons, quiz: c.quiz.map(q => ({ q: q.q, options: q.options })) })
    return page(c.title, slab(`<section aria-labelledby="course-title"><h2 id="course-title">${escape(c.title)}</h2>${c.lessons.map(l => `<h3>${escape(l.title)}</h3><p>${escape(l.text)}</p>`).join('')}<h3>Assessment</h3><form method="post" action="/me/training/${c.id}/attempts"><input type="hidden" name="revision" value="${c.revision}">${c.quiz.map((q, i) => `<fieldset><legend>${escape(`${i + 1}. ${q.q}`)}</legend>${q.options.map((o, j) => `<label class="check"><input type="radio" name="answers[${i}]" value="${j}" required> ${escape(o)}</label>`).join('')}</fieldset>`).join('')}<button>Submit answers</button></form></section>`), 200, { member: true, owner: person.name, className: 'course-page' })
   }
   const question = /^\/(?:api\/)?me\/questionnaire-assignments\/([a-f0-9-]{36})$/.exec(url.pathname)
   if (!question && /^\/(?:api\/)?me\/questionnaire-assignments(?:\/|$)/.test(url.pathname)) return json({ error: 'Question assignment not found.' }, 404)
   if (question && request.method === 'POST') {
    const result = await submitAssignedAnswer(env, person.id, question[1], await readInput(request, 100000), now)
    return isApi ? json(result, 201) : new Response(null, { status: 303, headers: { ...headers, location: url.pathname } })
   }
   if (question && ['GET', 'HEAD'].includes(request.method)) {
    const [assignment] = await memberAssignments(env, person.id, now, question[1])
    if (!assignment) return json({ error: 'Question assignment not found.' }, 404)
    if (isApi) return json(assignment)
    const { id, questionnaire, question_id, question: prompt, section, format, options, due_date, status, response } = assignment
    const allowed = options?.length ? `<p>Allowed values${format === 'multi-select' ? ' (enter a JSON list of values)' : ''}</p><ul>${options.map(o => `<li>${escape(o.label)} <code>${escape(o.value)}</code></li>`).join('')}</ul>` : ''
    return page('Questionnaire assignment', slab(`<section aria-labelledby="assigned-question"><h2 id="assigned-question">${escape(questionnaire)}</h2>
     <p>${escape([section,question_id,format].filter(Boolean).join(' · '))}</p><p>${escape(prompt)}</p><p>${stateChip(status)} · Due ${when(due_date)}</p>${allowed}
     ${response === null ? `<form method="post" action="/me/questionnaire-assignments/${id}"><label>Response<textarea name="response" required maxlength="10000"></textarea></label><p>The questionnaire owner will review your response for citations and approval.</p><button>Submit for review</button></form>` : `<h3>Your response</h3><blockquote>${escape(response)}</blockquote>`}
     <p><a href="/me#questionnaire-tasks">Back to my tasks</a></p></section>`), 200, { member: true, owner: person.name })
   }
   const access = /^\/(?:api\/)?me\/access\/([a-f0-9-]{36})$/.exec(url.pathname)
   if (access && request.method === 'POST') { await decideAccess(env, { id: person.id, name: person.name, email: person.email }, access[1], await readInput(request), now); return isApi ? json({ decided: true }) : new Response(null, { status: 303, headers: { ...headers, location: '/me#access-title' } }) }
   const ack = /^\/(?:api\/)?me\/assignments\/([a-f0-9-]{36})(\/acknowledge)?$/.exec(url.pathname)
   if (ack && ack[2] && request.method === 'POST') { await acknowledge(env, { id: session.operator.id, email: session.operator.email, displayName: session.operator.displayName }, person.id, ack[1], await readInput(request), now); return isApi ? json({ acknowledged: true }) : new Response(null, { status: 303, headers: { ...headers, location: '/me' } }) }
   if (!['GET', 'HEAD'].includes(request.method)) return json({ error: 'Method not allowed.' }, 405)
   const today = now.toISOString().slice(0, 10)
   const rows = (await env.DB.prepare("SELECT a.id,a.state,a.due_date,po.title,r.version,r.body,r.body_sha256,r.effective_date,k.acknowledged_at FROM policy_assignments a JOIN policies po ON po.id=a.policy_id JOIN policy_revisions r ON r.id=a.revision_id LEFT JOIN policy_acknowledgments k ON k.assignment_id=a.id WHERE a.person_id=? ORDER BY a.state='pending' DESC,a.due_date,po.title").bind(person.id).all<{ id: string; state: string; due_date: string; title: string; version: number; body: string; body_sha256: string; effective_date: string | null; acknowledged_at: string | null }>()).results
   if (ack) {
    const one = rows.find(r => r.id === ack[1]); if (!one) return json({ error: 'Not found.' }, 404)
    if (isApi) return json(one)
    return page(`${one.title}, version ${one.version}`, slab(`<section aria-labelledby="policy-text"><h2 id="policy-text">${escape(one.title)} · version ${one.version}</h2><p>Effective ${escape(one.effective_date ?? '')}. Text fingerprint <code>${one.body_sha256.slice(0, 16)}…</code></p>${policyMarkdown(one.body)}${one.state === 'pending' ? `<form method="post" action="/me/assignments/${one.id}/acknowledge"><input type="hidden" name="body_sha256" value="${one.body_sha256}"><button>I have read and accept version ${one.version}</button></form>` : `<p>${stateChip(one.state)} ${escape(one.acknowledged_at ?? '')}</p>`}<p><a href="/me">Back to my tasks</a></p></section>`), 200, { member: true, owner: person.name })
   }
   const view = rows.map(r => ({ id: r.id, title: r.title, version: r.version, due_date: r.due_date, status: r.state === 'pending' && r.due_date < today ? 'overdue' : r.state, acknowledged_at: r.acknowledged_at }))
   // Access-review items this person decides as resource owner or delegate, in open campaigns.
   const reviews = (await env.DB.prepare("SELECT i.id,i.display_name,i.source_label,i.provenance,i.attributes_json,r.name AS review,r.due_date,(SELECT d.decision FROM access_decisions d WHERE d.item_id=i.id ORDER BY d.at DESC,d.rowid DESC LIMIT 1) AS decision FROM access_review_items i JOIN access_reviews r ON r.id=i.review_id LEFT JOIN access_delegations g ON g.item_id=i.id WHERE r.completed_at IS NULL AND COALESCE(g.to_person_id,i.reviewer_person_id)=? ORDER BY r.due_date,i.display_name").bind(person.id).all<{ id: string; display_name: string; source_label: string; provenance: string; attributes_json: string; review: string; due_date: string; decision: string | null }>()).results.map(i => ({ ...i, attributes: JSON.parse(i.attributes_json), attributes_json: undefined, own: String(JSON.parse(i.attributes_json).email ?? '').toLowerCase() === person.email.toLowerCase() }))
   const learning = (await env.DB.prepare("SELECT a.id,a.course_id,a.revision,a.due_date,a.state,a.completed_at FROM training_assignments a WHERE a.person_id=? AND a.state!='departed' ORDER BY a.state='assigned' DESC,a.due_date").bind(person.id).all<{ id: string; course_id: string; revision: number; due_date: string; state: string; completed_at: string | null }>()).results.map(t => ({ ...t, title: course(t.course_id)?.title ?? t.course_id, status: t.state === 'assigned' && t.due_date < today ? 'overdue' : t.state }))
   const [onboarding = null] = await onboardingChecklists(env, person.id)
   const questionnaireAssignments = await memberAssignments(env, person.id, now)
   if (isApi) return json({ person: { name: person.name, email: person.email }, assignments: view, access: reviews, training: learning, onboarding, questionnaire_assignments: questionnaireAssignments })
   const questionnaireSlab = questionnaireAssignments.length ? slab(`<section aria-labelledby="questionnaire-tasks"><h2 id="questionnaire-tasks">Questionnaire assignments</h2>${table(['Questionnaire', 'Question', 'Status', 'Due'], questionnaireAssignments.map(a => [escape(a.questionnaire), `<a href="/me/questionnaire-assignments/${a.id}">${escape(a.question_id + ' · ' + a.question)}</a>`, stateChip(a.status), when(a.due_date)]), 'Questionnaire assignments')}</section>`) : ''
   const accessSlab = reviews.length ? slab(`<section aria-labelledby="access-title"><h2 id="access-title">Access to review</h2>${table(['Account', 'Source', 'Access', 'Due', 'Decision'], reviews.map(i => [escape(i.display_name), escape(i.source_label) + (i.provenance === 'manually-asserted' ? ' (manual list)' : ''), escape([i.attributes.roles ?? i.attributes.role, i.attributes.admin ? 'admin' : '', i.attributes.population].filter(Boolean).join(' · ') || '—'), when(i.due_date), i.own ? 'Your own access: the review owner delegates it.' : i.decision ? stateChip(i.decision) : `<form method="post" action="/me/access/${i.id}"><select name="decision" aria-label="Decision for ${escape(i.display_name)}"><option value="retain">Retain</option><option value="revoke">Revoke</option><option value="change">Change</option></select><input name="reason" required maxlength="1000" aria-label="Reason for ${escape(i.display_name)}" placeholder="Reason"><button class="button-secondary">Decide</button></form>`]), 'Access to review')}</section>`) : ''
   const trainingSlab = learning.length ? slab(`<section aria-labelledby="training-title"><h2 id="training-title">Training</h2>${table(['Course', 'Status', 'Due'], learning.map(t => [t.state === 'assigned' ? `<a href="/me/training/${t.course_id}?revision=${t.revision}">${escape(t.title)}</a>` : escape(t.title), stateChip(t.status), when(t.due_date)]), 'Training')}</section>`) : ''
   return page('My compliance tasks', (onboarding ? onboardingView(onboarding) : '') + questionnaireSlab + accessSlab + trainingSlab + slab(`<section aria-labelledby="mine-title"><h2 id="mine-title">Policies to acknowledge</h2><p class="panel-intro">Signed in as ${escape(session.operator.email)}. Read each policy and accept the version shown; your acceptance records the exact text and time.</p>${table(['Policy', 'Status', 'Due', 'Acknowledged'], view.map(v => [`<a href="/me/assignments/${v.id}">${escape(`${v.title} (version ${v.version})`)}</a>`, stateChip(v.status), when(v.due_date), escape(v.acknowledged_at ?? '—')]), 'Policies')}</section>`), 200, { member: true, owner: person.name })
  } catch (error) {
   if (!(error instanceof Refusal)) { console.error('Member door failed', error instanceof Error ? error.message : ''); return json({ error: 'Storage unavailable.' }, 503) }
   return isApi ? json({ error: error.message }, error.status) : page('Could not record', `<p role="alert">${escape(error.message)}</p><p><a href="/me">Back</a></p>`, error.status, { member: true, owner: person.name })
  }
 }
}
