import { operatorAuth, runtimeBindings, type Bindings } from '../../auth.server'
import { headers } from '../view'
import { boundedBody, Refusal } from '../upload'
import { MAX_ARCHIVE } from './zip'
import { MAPPING_VERSION, validateMapping } from './plan'
import { commit, jobAction, providerOf, readBundle, readBytes, readSource, reviewById, reviews, saveMapping, stage } from './storage'
import { reviewPage, shapePage } from './view'
import { moveInPage, bundleReviewPage } from './bundle/view'
import { BUNDLE_MAPPING_VERSION, identityReview, validateBundleMapping, type BundleMapping } from './bundle/plan'
import { importedRecords, reconcile, mappedExisting, recordsCsv } from './bundle/records'
import { classes } from './bundle/classes'
import { VANTA_DOCUMENTS } from './bundle/vanta-documents'
import type { BundleSummary } from './bundle/parse'
import type { Mapping, Review } from './types'
import { auditStatement } from '../door'
import { sha256 } from './base/provenance/identity'
const json=(value:unknown,status=200)=>Response.json(value,{status,headers})
const redirect=(id:string)=>new Response(null,{status:303,headers:{...headers,location:'/app/import/'+id}})
async function input(request:Request,review:Review){
 const text=new TextDecoder().decode(await boundedBody(request,65536))
 if(request.headers.get('content-type')?.startsWith('application/json')){try{const obj=JSON.parse(text);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw 0;return obj}catch{throw new Refusal('Use an input object.')}}
 if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))throw new Refusal('Use JSON or a form.')
 const form=new URLSearchParams(text)
 if(providerOf(review)!=='Drata'){const identity:{group:string|null;decision:string|null}[]=[];for(let i=0;form.has('group_'+i);i++)identity.push({group:form.get('group_'+i),decision:form.get('decision_'+i)});return{fingerprint:form.get('fingerprint'),approve:form.get('approve'),mapping:{identity}}}
 const controls=JSON.parse(review.summary_json).controls as {id:string}[]
 return{fingerprint:form.get('fingerprint'),approve:form.get('approve'),mapping:controls.map((_,i)=>({source_id:form.get('source_id_'+i),action:form.get('action_'+i),name:form.get('name_'+i),proof:form.get('proof_'+i),group:form.get('group_'+i),cadence:form.get('cadence_'+i),requirement_id:form.get('requirement_id_'+i),covered_from:form.get('covered_from_'+i),covered_to:form.get('covered_to_'+i)}))}
}
const download=(bytes:Uint8Array,name:string,originalName?:string)=>new Response(bytes as BodyInit,{headers:{...headers,'content-type':'application/octet-stream','content-disposition':`attachment; filename="${name}"`+(originalName?`; filename*=UTF-8''${encodeURIComponent(originalName).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}`:''),'content-security-policy':"default-src 'none'; sandbox",'content-length':String(bytes.length)}})
const uploadSources={drata:'Drata',vanta:'Vanta',secureframe:'Secureframe','comp-ai':'Comp AI',[VANTA_DOCUMENTS]:VANTA_DOCUMENTS} as const
// Call before evidenceHandler, which owns the broader /app namespace.
export function importHandler(clock:()=>Date=()=>new Date()){
 return async(request:Request,original:Bindings):Promise<Response|null>=>{
  const url=new URL(request.url),path=url.pathname
  if(!/^\/(?:app|api)\/import(?:\/|$)/.test(path))return null
  const env=runtimeBindings(original),api=path.startsWith('/api/')
  if(url.origin!==env.AUTH_ORIGIN||(request.headers.has('host')&&request.headers.get('host')?.toLowerCase()!==url.host.toLowerCase()))return json({error:'Invalid host.'},403)
  if(request.headers.get('sec-fetch-site')==='cross-site'||(request.headers.has('origin')&&request.headers.get('origin')!==env.AUTH_ORIGIN)||(!['GET','HEAD'].includes(request.method)&&request.headers.get('origin')!==env.AUTH_ORIGIN))return json({error:'Same-origin request required.'},403)
  const signedIn=await operatorAuth(env).getSession(request)
  if(!signedIn)return json({error:'Owner sign-in required.'},401)
  if(signedIn.operator.role!=='owner')return json({error:'Owner access required.'},403)
  const session=signedIn
  // LOG-001: every import write (upload, mapping, commit, resume, undo) is
  // audited with its outcome, including refusals and storage failures.
