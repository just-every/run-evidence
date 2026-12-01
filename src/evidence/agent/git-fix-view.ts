import { facts, personOptions, table } from '../program/view'
import type { Person } from '../program/people'
import type { Obligation } from '../remedy/storage'
import { gitFixKinds, type GitFixDecision, type GitFixProposal, type GitFixRetest, type GitFixRow } from '../remedy/git-fix'
import { escape } from '../view'
import { slab, stateChip } from '../ui'
import { usDateTime } from '../format'
import type { branchFailure } from './git-fix'

type Failure = Awaited<ReturnType<typeof branchFailure>>

function requestFacts(failure: NonNullable<Failure>) {
 return facts([
  ['Failed check', escape(`Found ${failure.branches} local branches. Requires at least ${failure.minimum}.`)],
  ['Repository', `<a href="/app/connections/${encodeURIComponent(failure.source.slice('private-git:'.length))}">${escape(failure.repository)}</a>`],
  ['Source read', escape(usDateTime(failure.read_at))],
  ['Test revision', escape(failure.revision)],
  ['Failure observation', `<code>${escape(failure.failure)}</code>`],
  ['Observed HEAD', `<code>${escape(failure.head)}</code>`],
 ])
}

export function gitFixPanel(obligation: Obligation, failure: Failure, history: GitFixRow[], current: GitFixRow | null, canExecute: boolean, people: Person[]) {
 if (!history.length && !failure) return ''
 const path = '/app/remediation/' + obligation.id + '/git-fix'
 const drafts = history.filter(row => row.kind === gitFixKinds.prepared)
 const requests = drafts.map(row => {
  const proposal = JSON.parse(row.body) as GitFixProposal
  const decisions = history.filter(item => item.kind !== gitFixKinds.prepared && item.kind !== gitFixKinds.retest && item.kind !== gitFixKinds.reported &&
   (JSON.parse(item.body) as GitFixDecision).proposal === row.id)
  const latest = decisions.at(-1)
  const decision = (latest?.kind ?? 'pending').replace('git fix ', '')
  const pending = current?.id === row.id
  const issued = !!latest && current?.id === latest.id && latest.kind === gitFixKinds.approved && obligation.state !== 'verified'
  const outcome = history.filter(item => item.kind === gitFixKinds.retest && (JSON.parse(item.body) as GitFixRetest).proposal === row.id)
  const work = history.filter(item => item.kind === gitFixKinds.reported && (JSON.parse(item.body) as GitFixDecision).proposal === row.id)
  const form = (actions: [string, string][]) => `<form method="post" action="${path}/${row.id}/decision"><label>Reason<input name="reason" maxlength="500" required></label>${actions.map(([action, label]) => `<button class="${action === 'approved' ? '' : 'button-secondary'}" name="action" value="${action}">${label}</button>`).join('')}</form>`
  const journal = decisions.length ? table(['Decision', 'By', 'When', 'Reason'], decisions.map(item => [
   escape(item.kind.replace('git fix ', '')), escape(item.actor_name), escape(usDateTime(item.at)), escape((JSON.parse(item.body) as GitFixDecision).reason),
  ])) : ''
  const reported = work.length ? table(['Assignee outcome', 'Recorded by', 'When'], work.map(item => [
   escape((JSON.parse(item.body) as GitFixDecision).reason), escape(item.actor_name), escape(usDateTime(item.at)),
  ])) : ''
  const canReport = obligation.state === 'open' || (obligation.state === 'awaiting verification' && !work.length)
  const record = canReport ? `<form method="post" action="/app/remediation/${obligation.id}/done"><input type="hidden" name="git_request" value="${row.id}"><label>Assignee outcome<input name="body" maxlength="1000" required></label><button>Record work for re-test</button></form>` : ''
  const proof = outcome.length ? table(['Re-test result', 'Approved ref', 'Evaluated', 'Observation', 'Collection run'], outcome.map(item => {
   const recheck = JSON.parse(item.body) as GitFixRetest
   const ref = recheck.ref_matches === undefined ? 'Unavailable' : recheck.ref_matches ? 'Matches' : 'Missing or wrong commit'
   return [stateChip(recheck.result), ref, escape(usDateTime(item.at)), `<code>${escape(item.observation_id)}</code>`, `<code>${escape(recheck.collection)}</code>`]
  })) : ''
  return `<article><h3>Branch request ${stateChip(decision)}</h3>${requestFacts(proposal)}${facts([
   ['Assignee', escape(proposal.assignee.name)],
   ['Proposed ref', `<code>+ refs/heads/${escape(proposal.branch)} → ${escape(proposal.head)}</code>`],
   ['Rationale', 'Adding one local branch at the observed commit meets the recorded minimum.'],
   ['Risk', 'The extra ref may affect tooling that watches local branches. Keep the branch local.'],
   ['Rollback', 'Confirm the new branch still points to the approved commit before removing it locally. Re-run the collector to record the result.'],
  ])}${journal}${issued && canExecute ? `<p>Give this command to ${escape(proposal.assignee.name)} to run in the registered repository.</p><pre>git branch -- ${escape(proposal.branch)} ${escape(proposal.head)}</pre>${record}<p>After recording the outcome, add this argument to the updated <a href="/app/connections/${encodeURIComponent(proposal.source.slice('private-git:'.length))}">private Git collector</a> command to check the exact ref and branch count.</p><pre>--verify-request ${escape(row.id)}:${escape(proposal.head)}</pre>` : ''}
  ${issued && !canExecute ? '<p>This request is inactive. Withdraw it before preparing a new request.</p>' : ''}${issued ? form([['withdrawn', 'Withdraw request']]) : ''}
  ${pending ? form([...(failure?.failure === proposal.failure ? [['approved', 'Approve exact branch request'] as [string, string]] : []), ['rejected', 'Reject request']]) : ''}${reported}${proof}</article>`
 })
 const prepare = failure && current?.kind !== gitFixKinds.prepared && current?.kind !== gitFixKinds.approved
  ? `${requestFacts(failure)}<form method="post" action="${path}"><label>Assignee<select name="assignee" required>${personOptions(people)}</select></label><button class="button-secondary">Investigate Git drift</button></form>` : ''
 return slab(`<section id="git-fix" aria-labelledby="git-fix-title"><h2 id="git-fix-title">Git drift investigation</h2>${prepare}${requests.reverse().join('')}</section>`)
}
