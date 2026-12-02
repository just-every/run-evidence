import { runtimeBindings,type Bindings } from '../../auth.server'
import { auditStatement, readInput, text, uuid } from '../door'
import { safeHeaders } from '../review/frame'
import { capabilityAllowed } from '../archive/capabilities'
import { Refusal } from '../upload'
import { categories,credential,settings } from './model'
import { confirm,subscribe,unsubscribe } from './subscribers'
import { currentCustomerGrant,customerAccess,grantActor,grantRecords,submitToRecord } from './grants'
import { publicControlStatus } from './control-status'
import { publicFeed } from './data'
import { subprocessorList } from './updates'
import { deliveryWebhook } from './events'
import { publicReport,publicReports,reportAccess,reportSecret,requestReport } from './reports'
import { reportDownloadPage,reportRequestedPage,reportRequestPage } from './report-view'
const requestPath=new RegExp(`^/trust/reports/(${uuid})/request$`)
const downloadPath=new RegExp(`^/trust/reports/(${uuid})/download/(${reportSecret})$`)
import { answerQuestion, questionLimit } from './questions'
import { confirmationPage,trustMessage,trustPublicPage,trustQuestionPage } from './public-view'
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:safeHeaders})
export function trustPublicHandler(clock:()=>Date=()=>new Date()) {
 return async(request:Request,original:Bindings):Promise<Response|null>=>{
  const url=new URL(request.url),path=url.pathname
  if(path!=='/trust'&&!path.startsWith('/trust/'))return null
  const env=runtimeBindings(original),now=clock(),wantsJson=path.endsWith('/feed')||(request.headers.get('accept')??'').includes('application'+'/'+'json')||(request.headers.get('content-type')??'').startsWith('application'+'/'+'json')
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
   const reportRequest=requestPath.exec(path),reportDownload=downloadPath.exec(path)
   if(reportRequest||reportDownload) {
    if(!['GET','HEAD','POST'].includes(request.method))throw new Refusal('Method not allowed.',405)
    const submit=request.method==='POST'
    // The no-referrer public form can send Origin:null on same-origin POSTs.
    const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site')
    if(submit&&(site==='cross-site'||(origin!==env.AUTH_ORIGIN&&!(origin==='null'&&site==='same-origin'))))throw new Refusal('Same-origin request required.',403)
    if(reportRequest) {
     if(!submit)return withoutHeadBody(request,await reportRequestPage(await publicReport(env,reportRequest[1])))
     const result=await requestReport(env,reportRequest[1],await readInput(request,16384),now)
     return wantsJson?json(result,201):reportRequestedPage(result.request_code)
    }
    const [,id,token]=reportDownload!
    const result=await reportAccess(env,id,token,clock,submit?await readInput(request,4096):undefined)
    return result instanceof Response?result:withoutHeadBody(request,await reportDownloadPage(result.title,path))
   }
   const customer=/^\/trust\/customer\/([a-f0-9]{64})(?:\/feed|\/questions|\/updates\/([a-f0-9-]{36})\/submissions)?$/.exec(path)
   const isQuestion=path==='/trust/questions'||!!customer&&path.endsWith('/questions')
   if(path!=='/trust'&&path!=='/trust/feed'&&path!=='/trust/subprocessors'&&path!=='/trust/subscribe'&&!isQuestion&&!customer)throw new Refusal('Not found.',404)
   if(isQuestion) {
    if(request.method!=='POST')throw new Refusal('Method not allowed.',405)
    const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site')
    // The no-referrer policy makes same-origin browser form submissions opaque.
    const sameOrigin=origin===env.AUTH_ORIGIN||origin==='null'&&site==='same-origin'
    if(!sameOrigin||site==='cross-site')throw new Refusal('Same-origin request required.',403)
   }
   const grant=customer?await customerAccess(env,customer[1],now):null
   if(customer&&!grant)throw new Refusal('Not found.',404)
   const rules=await settings(env)
   if(!rules.public_enabled||!await capabilityAllowed(env,'shares'))throw new Refusal('Trust center is unavailable.',404)
   if(isQuestion) {
    const question=text(await readInput(request,8192),'question',questionLimit)
    const page=customer?'/trust/customer/'+customer[1]:'/trust'
    const sources=await publicFeed(env,grant?.id??null,null,clock())
    const answer=answerQuestion(question,sources,page)
    const response=wantsJson?json(answer):await trustQuestionPage(page,answer)
    if(grant) {
     const cited=answer.citations.filter(c=>c.href.startsWith(page+'#')).map(c=>c.id)
     if(cited.length)await auditStatement(env,grantActor(grant),'trust.customer-read',grant.id,clock(),'succeeded','Q&A statement citations: '+cited.join(', ')).run()
    }
    await checkDisclosure(grant?.id)
    return response
   }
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
   const category=url.searchParams.get('category'),categoryRows=await categories(env,true)
   if(category&&!categoryRows.some(c=>c.slug===category))throw new Refusal('Choose a listed category.')
   if(path==='/trust/subprocessors')return json(await subprocessorList(env,now))
   const [updates,subprocessors,controlStatus,reports]=await Promise.all([publicFeed(env,grant?.id??null,category,now),subprocessorList(env,now),publicControlStatus(env,now),publicReports(env)])
   const permissions=grant?await grantRecords(env,grant.id):[]
   const submissions=grant?(await env.DB.prepare('SELECT * FROM trust_submissions WHERE grant_id=? ORDER BY submitted_at,id').bind(grant.id).all<import('./grants').Submission>()).results:[]
   if(grant)await auditStatement(env,grantActor(grant),'trust.customer-read',grant.id,now,'succeeded','Named records: '+updates.filter(u=>permissions.some(p=>p.update_id===u.id)).map(u=>u.id).join(', ')).run()
   const legalEntities=wantsJson?[]:(await env.DB.prepare("SELECT DISTINCT legal_entity FROM programs WHERE trim(legal_entity)<>'' ORDER BY legal_entity").all<{legal_entity:string}>()).results.map(p=>p.legal_entity)
   const response=wantsJson?json({updates,subprocessors,categories:categoryRows,control_status:controlStatus,permissions,submissions,reports}):await trustPublicPage(updates,subprocessors,categoryRows,controlStatus,customer?.[1],!!rules.confirmations_enabled,permissions,submissions,legalEntities,reports)
   await checkDisclosure(grant?.id)
   return withoutHeadBody(request,response)
  }catch(error) {
   if(error instanceof Refusal)return wantsJson?json({error:error.message},error.status):new Response(error.message+'\n',{status:error.status,headers:{...safeHeaders,'content-type':'text'+'/'+'plain; charset=utf-8'}})
   return json({error:'Trust storage unavailable; no result is claimed.'},503)
  }

  // A grant or publication can change while sources are read and a page is rendered.
  async function checkDisclosure(grantId?:string) {
   if(grantId) {
    const live=await currentCustomerGrant(env,grantId)
    if(!live||live.revoked_at||live.expires_at<=clock().toISOString())throw new Refusal('Not found.',404)
    return
   }
   if(!(await settings(env)).public_enabled||!await capabilityAllowed(env,'shares'))throw new Refusal('Trust center is unavailable.',404)
  }
 }
}
const withoutHeadBody=(request:Request,response:Response)=>request.method==='HEAD'?new Response(null,{status:response.status,headers:response.headers}):response
