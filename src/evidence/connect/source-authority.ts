import { fileVaultStale, macProvider } from '../collector/profile'
import type {Bindings} from '../../auth.server'
interface SourceAuthority {id:string;provider:string;config_json:string;last_attempt_at:string|null;status:string;rotated_at:string|null;last_success_at:string|null}
// Current assurance must not survive withdrawn authority. Historical source
// facts and observations remain unchanged; this is a current-state fence.
export const sourceAuthorities=async(env:Bindings)=>(await env.DB.prepare("SELECT id,provider,CASE WHEN provider=? THEN config_json ELSE '{}' END AS config_json,status,rotated_at,last_success_at,last_attempt_at FROM connections").bind(macProvider).all<SourceAuthority>()).results
export function sourceAuthorityGap(ref:string,authorities:SourceAuthority[]):string|null {
 const source=authorities.find(c=>ref===c.id||ref.endsWith(':'+c.id))
 if(!source)return null // Internal registers and explicitly reported sources are separate doors.
 if(source.status!=='active')return 'Source connection is '+source.status+'; a fresh authorized read is required'
 const lastAuthorizedRead = source.provider === macProvider ? source.last_attempt_at : source.last_success_at
 if(source.rotated_at&&(!lastAuthorizedRead||lastAuthorizedRead<source.rotated_at))return 'Source authority changed; no read under the renewed grant is recorded'
 return null
}

export function sourceReadStale(ref: string, observedAt: string | null, authorities: SourceAuthority[], now: Date, maxAgeMs = Infinity) {
 if (!observedAt) return true
 const mac = ref.startsWith(macProvider + ':') ? authorities.find(c => c.provider === macProvider && ref === macProvider + ':' + c.id) : undefined
 return mac ? fileVaultStale(observedAt, now, mac.config_json) : now.getTime() - Date.parse(observedAt) > maxAgeMs
}
