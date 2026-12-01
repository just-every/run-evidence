import type { Bindings } from '../../auth.server'
import { explain } from '../tests/criteria'
import { runTest } from '../tests/engine'
import { readiness } from './readiness'
import type { ProgramRow } from './storage'

interface ScanCheck {
 id: string
 name: string
 resource_type: string
}

export async function scanProgram(env: Bindings, program: ProgramRow, now: Date) {
 const { requirements } = await readiness(env, program, now)
 const controls = new Map(requirements.filter(r => r.state === 'included').flatMap(r => r.controls.map(c => [c.id, c] as const)))
 const ids = [...new Set([...controls.values()].flatMap(c => c.test_ids))]
 const definitions = (await env.DB.prepare('SELECT id,name,resource_type FROM tests WHERE enabled=1 AND id IN (SELECT value FROM json_each(?)) ORDER BY name,id').bind(JSON.stringify(ids)).all<ScanCheck>()).results
 const runs = []
 const incompleteChecks: ScanCheck[] = []
 for (const test of definitions) {
  try {
   runs.push({ test, ...await runTest(env, test.id, 'manual', now) })
  } catch {
   // Each check commits independently. Keep the completed results visible if a later check fails to run.
   incompleteChecks.push(test)
  }
 }

 const unresolvedRuns = runs.filter(r => r.observations.some(o => o.result === 'fail' || o.result === 'unknown')).map(r => r.run)
 const details = unresolvedRuns.length ? (await env.DB.prepare(`SELECT o.id,r.display_name,b.id AS obligation
  FROM observations o LEFT JOIN resources r ON r.id=o.resource_id
  LEFT JOIN obligations b ON o.result='fail' AND b.test_id=o.test_id AND b.resource_id=o.resource_id
  WHERE o.result IN ('fail','unknown') AND o.run_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(unresolvedRuns)).all<{ id: string; display_name: string | null; obligation: string | null }>()).results : []
 const byObservation = new Map(details.map(row => [row.id, row]))
 const checks = runs.map(({ test, run, observations }) => {
  const issues = (result: 'fail' | 'unknown') => observations.filter(o => o.result === result).map(o => {
   const detail = byObservation.get(o.id)
   return { resource: detail?.display_name ?? 'Resource unavailable', reason: explain(o), obligation: detail?.obligation ?? null }
  })
  return { ...test, run, passed: observations.filter(o => o.result === 'pass').length, failed: issues('fail'), unavailable: issues('unknown'), notApplicable: observations.filter(o => o.result === 'not applicable').length, empty: observations.length === 0 }
 })
 const evaluated = new Set(checks.filter(c => c.passed || c.failed.length).map(c => c.id))
 const incomplete = new Set(incompleteChecks.map(c => c.id))
 const missingProof = [...controls.values()].flatMap(c => c.evidence.filter(e => e.gap !== 'covered' && e.gap !== 'due soon').map(e => ({ id: e.id, name: e.name, control: c.name, gap: e.gap })))
 const untestedControls = [...controls.values()].filter(c => !c.test_ids.some(id => evaluated.has(id))).map(c => ({
  id: c.id, name: c.name, hasCheck: c.test_ids.length > 0, incomplete: c.test_ids.some(id => incomplete.has(id)),
 }))
 return { checks, incompleteChecks, missingProof, untestedControls, controlCount: controls.size }
}
