import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import type { Bindings } from './auth.server'
import { auditStatement } from './evidence/door'
import declaration from './first-run.json'

export const { content: companyContent } = declaration as typeof declaration & { content?: FirstRunContent }
const actor = { id: 'installer', name: 'Evidence setup', kind: 'system' } as const
const action = 'setup.company-starter'
const subject = 'desk'

export async function applyFirstRun(env: Bindings, content: FirstRunContent) {
 const offers = content.offers ?? []
 if (!Array.isArray(offers) || offers.some(offer => typeof offer?.name !== 'string' || !offer.name.trim() || offer.name.length > 160)) {
  throw new Error('First-run offers need a name of up to 160 characters.')
 }
 const names = [...new Set(offers.map((offer: { name: string }) => offer.name.trim()))]
 const items = names.length
  ? names.map(name => ({ control: 'Review delivery records for ' + name, proof: 'Dated delivery review checklist for ' + name }))
  : [{ control: 'Review access to customer records', proof: 'Dated access review checklist' }]
 const rows = JSON.stringify(items.map(item => ({ ...item, id: crypto.randomUUID(), requirement: crypto.randomUUID() })))
 const now = new Date(), created = now.toISOString()
 // A populated desk or a prior starter audit leaves the installation's work intact.
 // D1 serializes the guard, both inserts and the audit in one transaction.
 await env.DB.batch([
  env.DB.prepare(`INSERT INTO controls(id,name,group_name,created_at)
   SELECT value->>'id',value->>'control','Operations',? FROM json_each(?)
   WHERE NOT EXISTS (SELECT 1 FROM controls)
     AND NOT EXISTS (SELECT 1 FROM product_audit WHERE action=? AND subject=?)`)
   .bind(created,rows,action,subject),
  env.DB.prepare(`INSERT INTO requirements(id,control_id,name,cadence,created_at)
   SELECT j.value->>'requirement',c.id,j.value->>'proof','monthly',?
   FROM json_each(?) j JOIN controls c ON c.id=j.value->>'id'`).bind(created,rows),
  auditStatement(env,actor,action,subject,now,'succeeded',
   `Prepared ${items.length} starter controls with monthly proof requirements from installation answers.`,{afterChange:true}),
 ])
}
