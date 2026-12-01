import { acceptReportNda, publicReport, publicReports, reportAccess, reportDownload, requestReport } from './reports'
import { reportAccessPage, reportAccessProblem, reportRequestPage } from './report-view'
import { runtimeBindings,type Bindings } from '../../auth.server'
import { auditStatement, readInput, uuid } from '../door'
import { safeHeaders } from '../review/frame'
import { capabilityAllowed } from '../archive/capabilities'
import { Refusal } from '../upload'
import { categories,credential,settings } from './model'
import { confirm,subscribe,unsubscribe } from './subscribers'
import { customerAccess,grantActor,grantRecords,submitToRecord } from './grants'
import { publicFeed } from './data'
import { subprocessorList } from './updates'
import { deliveryWebhook } from './events'
import { confirmationPage,trustMessage,trustPublicPage } from './public-view'
const requestPath=new RegExp(`^/trust/reports/(${uuid})$`)
const accessPath=/^\/trust\/report-access\/([a-f0-9]{64})(?:\/(accept|download))?$/
const requireSameOrigin=(request:Request,env:Bindings)=>{
 const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site')
 // The public pages use no-referrer, which can produce Origin: null on a form POST.
 if(site==='cross-site'||(origin!==env.AUTH_ORIGIN&&!(origin==='null'&&site==='same-origin')))throw new Refusal('Same-origin request required.',403)
}
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:safeHeaders})
export function trustPublicHandler(clock:()=>Date=()=>new Date()) {
 return async(request:Request,original:Bindings):Promise<Response|null>=>{
  const url=new URL(request.url),path=url.pathname
  if(path!=='/trust'&&!path.startsWith('/trust/'))return null
  const env=runtimeBindings(original),now=clock(),wantsJson=path.endsWith('/feed')||(request.headers.get('accept')??'').includes('application'+'/'+'json')||(request.headers.get('content-type')??'').startsWith('application'+'/'+'json')
  const reportLink=accessPath.exec(path)
  try {
   if(url.origin!==env.AUTH_ORIGIN||(request.headers.has('host')&&request.headers.get('host')?.toLowerCase()!==url.host.toLowerCase()))throw new Refusal('Invalid host.',403)
   const webhook=/^\/trust\/mail\/events\/(resend|sendgrid)$/.exec(path)
   if(webhook){if(request.method!=='POST')throw new Refusal('Method not allowed.',405);return json(await deliveryWebhook(env,request,webhook[1] as 'resend'|'sendgrid',now),202)}
   const tokenRoute=/^\/trust\/(confirm|unsubscribe)\/([a-f0-9]{64})$/.exec(path)
   if(tokenRoute) {
    const [,action,token]=tokenRoute
    if(!['GET','HEAD','POST'].includes(request.method))throw new Refusal('Method not allowed.',405)
    if(action==='unsubscribe') {
     // RFC 8058 POSTs come from mailbox providers, with no owner session or Origin.
     if(request.method==='HEAD')return new Response(null,{status:200,headers:safeHeaders})
     const result=await unsubscribe(env,token,now)
     return wantsJson?json(result):trustMessage('Unsubscribed','You will no longer receive any trust updates. Your withdrawal takes effect immediately.')
    }
    if(!await credential(env,'confirmation',token,now))throw new Refusal('Confirmation link is invalid or expired.',404)
    if(request.method!=='POST')return confirmationPage(token)
    if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.has('origin')&&!['null',env.AUTH_ORIGIN].includes(request.headers.get('origin')!))throw new Refusal('Same-origin confirmation required.',403)
    const result=await confirm(env,token,now)
    return wantsJson?json(result):trustMessage('Subscription confirmed','You will receive updates in the categories you selected.')
   }
   const reportRequest=requestPath.exec(path)
   if(reportRequest) {
    if(request.method==='POST') {
     requireSameOrigin(request,env)
     const result=await requestReport(env,reportRequest[1],await readInput(request),now)
     if(wantsJson)return json(result,202)
     const response=await trustMessage('Report access requested','The owner will review your request and can send a private access link to your work email.')
     return new Response(response.body,{status:202,headers:response.headers})
    }
    if(!['GET','HEAD'].includes(request.method))throw new Refusal('Method not allowed.',405)
    const report=await publicReport(env,reportRequest[1])
    if(!report)throw new Refusal('Report is unavailable.',404)
    const response=wantsJson?json(report):await reportRequestPage(report)
    return request.method==='HEAD'?new Response(null,{headers:response.headers}):response
   }
   if(reportLink) {
    const [,token,action]=reportLink,base='/trust/report-access/'+token
    if(action==='accept') {
     if(request.method!=='POST')throw new Refusal('Method not allowed.',405)
     requireSameOrigin(request,env)
     const result=await acceptReportNda(env,token,await readInput(request),request,clock)
     return wantsJson?json(result,201):new Response(null,{status:303,headers:{...safeHeaders,location:base}})
    }
    if(!['GET','HEAD'].includes(request.method))throw new Refusal('Method not allowed.',405)
    if(action==='download') {
     const {bytes,filename}=await reportDownload(env,token,clock)
     return new Response(request.method==='HEAD'?null:bytes,{headers:{...safeHeaders,
      'content-type':'application/octet-stream','content-length':String(bytes.byteLength),
      'content-disposition':`attachment; filename="report"; filename*=UTF-8''${encodeURIComponent(filename).replace(/'/g,'%27')}`,
      'content-security-policy':"default-src 'none'; sandbox"}})
    }
    const row=await reportAccess(env,token,now)
    if(!row)throw new Refusal('Report access is unavailable.',404)
    await auditStatement(env,{id:row.request_id,name:'Report requester',kind:'token'},'trust.report-access-viewed',row.request_id,now,'succeeded','',{revision:row.version}).run()
    const response=wantsJson?json({title:row.title,version:row.version,body:row.body,accepted_at:row.accepted_at}):await reportAccessPage(base,row)
    return request.method==='HEAD'?new Response(null,{headers:response.headers}):response
   }
   const customer=/^\/trust\/customer\/([a-f0-9]{64})(?:\/feed|\/updates\/([a-f0-9-]{36})\/submissions)?$/.exec(path)
   if(path!=='/trust'&&path!=='/trust/feed'&&path!=='/trust/subprocessors'&&path!=='/trust/subscribe'&&!customer)throw new Refusal('Not found.',404)
   const grant=customer?await customerAccess(env,customer[1],now):null
   if(customer&&!grant)throw new Refusal('Not found.',404)
   const rules=await settings(env)
   if(!rules.public_enabled||!await capabilityAllowed(env,'shares'))throw new Refusal('Trust center is unavailable.',404)
   if(path==='/trust/subscribe') {
    if(request.method!=='POST')throw new Refusal('Method not allowed.',405)
    // Bearer-free sign-up is same-origin. Public pages use no-referrer, which
    // permits Origin:null on the in-product form without accepting foreign sites.
    if(![env.AUTH_ORIGIN,'null'].includes(request.headers.get('origin')??'')||request.headers.get('sec-fetch-site')==='cross-site')throw new Refusal('Same-origin request required.',403)
    const result=await subscribe(env,await readInput(request),now)
    return wantsJson?json(result,202):trustMessage('Check your email','If confirmation is needed, a link has been sent to that address. Confirm it to start receiving updates.')
   }
   if(customer?.[2]&&grant) {
    if(request.method!=='POST')throw new Refusal('Method not allowed.',405)
    if(![env.AUTH_ORIGIN,'null'].includes(request.headers.get('origin')??'')||request.headers.get('sec-fetch-site')==='cross-site') {
     await auditStatement(env,grantActor(grant),'trust.customer-submit',customer[2],now,'refused','Same-origin submission required').run()
     throw new Refusal('Same-origin submission required.',403)
    }
    const result=await submitToRecord(env,grant,customer[2],await readInput(request),now)
    return wantsJson?json(result,201):new Response(null,{status:303,headers:{...safeHeaders,location:'/trust/customer/'+customer[1]}})
   }
   if(!['GET','HEAD'].includes(request.method))throw new Refusal('Method not allowed.',405)
   const category=url.searchParams.get('category'),categoryRows=await categories(env)
   if(category&&!categoryRows.some(c=>c.slug===category))throw new Refusal('Choose a listed category.')
   const [updates,subprocessors]=await Promise.all([publicFeed(env,grant?.id??null,category,now),subprocessorList(env,now)])
   const permissions=grant?await grantRecords(env,grant.id):[]
   const submissions=grant?(await env.DB.prepare('SELECT * FROM trust_submissions WHERE grant_id=? ORDER BY submitted_at,id').bind(grant.id).all<import('./grants').Submission>()).results:[]
   if(grant)await auditStatement(env,grantActor(grant),'trust.customer-read',grant.id,now,'succeeded','Named records: '+updates.filter(u=>permissions.some(p=>p.update_id===u.id)).map(u=>u.id).join(', ')).run()
   if(path==='/trust/subprocessors')return json(subprocessors)
   const legalEntities=wantsJson?[]:(await env.DB.prepare("SELECT DISTINCT legal_entity FROM programs WHERE trim(legal_entity)<>'' ORDER BY legal_entity").all<{legal_entity:string}>()).results.map(p=>p.legal_entity)
   const reports=await publicReports(env)
   return wantsJson?json({updates,subprocessors,categories:categoryRows,permissions,submissions,reports}):trustPublicPage(updates,subprocessors,categoryRows,customer?.[1],!!rules.confirmations_enabled,permissions,submissions,legalEntities,reports)
  }catch(error) {
   if(error instanceof Refusal&&reportLink&&!wantsJson&&[400,403,409,503].includes(error.status))return reportAccessProblem('/trust/report-access/'+reportLink[1],error.message,error.status)
   if(error instanceof Refusal)return wantsJson?json({error:error.message},error.status):new Response(error.message+'\n',{status:error.status,headers:{...safeHeaders,'content-type':'text'+'/'+'plain; charset=utf-8'}})
   return json({error:'Trust storage unavailable; no result is claimed.'},503)
  }
 }
}
