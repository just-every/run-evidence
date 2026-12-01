import type { Bindings } from '../../auth.server'
import { Refusal } from '../upload'
const reviewingGrant = `SELECT g.role FROM access_grants g WHERE g.email=o.email AND g.revoked_at IS NULL
 AND g.scope_kind='business' AND g.role IN ('administrator','compliance_manager')`
// A policy reviewer has an active account, a current role and a record in People.
export const currentReviewer = `o.status='active' AND (o.role='owner' OR EXISTS(${reviewingGrant})) AND NOT EXISTS(
 SELECT 1 FROM people_departures d WHERE d.person_id=p.id
)`

// AGENT-006 reviewer-role check: the named security or legal reviewer must hold
// the reviewing authority. The installation owner does; otherwise an active
// account holding administrator or compliance manager for the whole business.
// A name in People alone grants nothing.
export async function requireReviewer(env: Bindings, person: { name: string; email: string }) {
 const role = await env.DB.prepare(`SELECT CASE WHEN o.role='owner' THEN 'owner' ELSE (${reviewingGrant} ORDER BY g.role LIMIT 1) END AS role
 FROM oa_operators o WHERE o.email=? AND o.status='active'`).bind(person.email.toLowerCase()).first<string>('role')
 if (!role) throw new Refusal(`${person.name} holds no security or legal reviewing role. Grant administrator or compliance manager in Access, or name the owner.`, 403)
 return role
}
