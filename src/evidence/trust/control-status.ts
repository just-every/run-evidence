import type { Bindings } from '../../auth.server'
import { auditStatement, list, text, type Actor, type Input } from '../door'
import { testChecks } from '../tests/storage'
import { Refusal } from '../upload'
import { flag } from './model'

interface ControlCategory { id: string; name: string; published: number; test_ids: string[] }
export interface PublicControlStatus { name: string; status: 'Monitored' | 'Under review'; last_successful_check_at: string | null }

async function controlCategories(env: Bindings, publishedOnly = false): Promise<ControlCategory[]> {
 const { results } = await env.DB.prepare(`SELECT c.id,c.name,c.published,
  (SELECT json_group_array(test_id ORDER BY test_id) FROM trust_control_tests WHERE category_id=c.id) AS test_ids
  FROM trust_control_categories c WHERE (?=0 OR c.published=1) ORDER BY c.name`).bind(Number(publishedOnly)).all<Omit<ControlCategory,'test_ids'> & { test_ids: string }>()
 return results.map(c => ({ ...c, test_ids: JSON.parse(c.test_ids) }))
}

export async function controlStatusSettings(env: Bindings) {
 const [categories, tests] = await Promise.all([
  controlCategories(env),
  env.DB.prepare('SELECT id,name,enabled FROM tests ORDER BY name,id').all<{ id: string; name: string; enabled: number }>(),
 ])
 return { categories, tests: tests.results }
}

export async function saveControlCategory(env: Bindings, actor: Actor, input: Input, now: Date, categoryId?: string) {
 const id = categoryId ?? crypto.randomUUID()
 const name = text(input, 'name', 80), testIds = list(input, 'test_ids'), published = flag(input.published)
 if (!testIds.length) throw new Refusal('Choose at least one test for the control category.')
 const [prior, duplicate, tests] = await env.DB.batch<{ id?: string; published?: number }>([
  env.DB.prepare('SELECT published FROM trust_control_categories WHERE id=?').bind(id),
  env.DB.prepare('SELECT id FROM trust_control_categories WHERE name=? AND id<>?').bind(name, id),
  env.DB.prepare('SELECT id FROM tests WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(testIds)),
 ])
 if (categoryId && !prior.results.length) throw new Refusal('Control category not found.', 404)
 if (duplicate.results.length) throw new Refusal('A control category already has this name.', 409)
 if (tests.results.length !== testIds.length) throw new Refusal('Choose listed tests for this installation.')
 const action = published ? 'published' : prior.results[0]?.published ? 'unpublished' : 'saved'
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO trust_control_categories(id,name,published) VALUES(?,?,?)
   ON CONFLICT(id) DO UPDATE SET name=excluded.name,published=excluded.published`).bind(id, name, Number(published)),
  env.DB.prepare('DELETE FROM trust_control_tests WHERE category_id=?').bind(id),
  env.DB.prepare('INSERT INTO trust_control_tests(category_id,test_id) SELECT ?,value FROM json_each(?)').bind(id, JSON.stringify(testIds)),
  auditStatement(env, actor, 'trust.control-category-'+action, id, now, 'succeeded', name),
 ])
 return { id, name, published, test_ids: testIds }
}

export async function publicControlStatus(env: Bindings, now: Date): Promise<PublicControlStatus[]> {
 const categories = await controlCategories(env, true)
 const checks = await testChecks(env, [...new Set(categories.flatMap(c => c.test_ids))], now)
 return categories.map(({ name, test_ids }) => {
  const linked = test_ids.map(id => checks.get(id))
  const passing = linked.length > 0 && linked.every(check => check?.passing)
  // Use the oldest of the linked tests' last successful full checks so a
  // recent pass on one test cannot make the whole category appear newer.
  const passedAt = linked.map(check => check?.lastPassed ?? '')
  return { name, status: passing ? 'Monitored' : 'Under review', last_successful_check_at: passedAt.sort()[0] || null }
 })
}
