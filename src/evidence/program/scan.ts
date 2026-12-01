import type { Bindings } from '../../auth.server'
import { explain } from '../tests/criteria'
import { runTest } from '../tests/engine'
import { readiness } from './readiness'
import type { ProgramRow } from './storage'

export async function scanProgram(env: Bindings, program: ProgramRow, now: Date) {
 const { requirements } = await readiness(env, program, now)
 const controls = new Map(requirements.filter(r => r.state === 'included').flatMap(r => r.controls.map(c => [c.id, c] as const)))
 const ids = [...new Set([...controls.values()].flatMap(c => c.test_ids))]
 const definitions = (await env.DB.prepare('SELECT id,name,resource_type FROM tests WHERE enabled=1 AND id IN (SELECT value FROM json_each(?)) ORDER BY name,id').bind(JSON.stringify(ids)).all<{ id: string; name: string; resource_type: string }>()).results
 const runs = []
 for (const test of definitions) runs.push({ test, ...await runTest(env, test.id, 'manual', now) })

 const unresolvedIds = [...new Set(runs.flatMap(r => r.observations.filter(o => o.result === 'fail' || o.result === 'unknown').map(o => o.resource_id)))]
 const resources = unresolvedIds.length ? (await env.DB.prepare('SELECT id,display_name FROM resources WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(unresolvedIds)).all<{ id: string; display_name: string }>()).results : []
 const labels = new Map(resources.map(r => [r.id, r.display_name]))
 const checks = runs.map(({ test, run, observations }) => {
  const issues = (result: 'fail' | 'unknown') => observations.filter(o => o.result === result).map(o => ({ resource: labels.get(o.resource_id) ?? 'Resource unavailable', reason: explain(o) }))
  return { ...test, run, passed: observations.filter(o => o.result === 'pass').length, failed: issues('fail'), unavailable: issues('unknown'), notApplicable: observations.filter(o => o.result === 'not applicable').length, empty: observations.length === 0 }
 })
 const evaluated = new Set(checks.filter(c => c.passed || c.failed.length).map(c => c.id))
 const missingProof = [...controls.values()].flatMap(c => c.evidence.filter(e => e.gap !== 'covered' && e.gap !== 'due soon').map(e => ({ id: e.id, name: e.name, control: c.name, gap: e.gap })))
 const untestedControls = [...controls.values()].filter(c => !c.test_ids.some(id => evaluated.has(id))).map(c => ({ id: c.id, name: c.name, hasCheck: c.test_ids.length > 0 }))
 return { checks, missingProof, untestedControls, controlCount: controls.size }
}
