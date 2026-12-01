// Runs in the top-level isolated world after an explicit extension action.
// The browser's DOM boundary prevents access to foreign and opaque documents.
var pendingPortalScan
function scanPortalPage(scanId) {
 const {page,targets}=portalStructure()
 if(scanId)pendingPortalScan={scanId,targets}
 return page
}

function portalStructure() {
 const fields=[],unsupported=[],targets=new Map()
 let skippedFrames=0
 const fieldId=(formId,key)=>formId+':'+key
 const cleanText=node=>{const copy=node.cloneNode(true);for(const child of copy.querySelectorAll('input,textarea,select,button,script,style'))child.remove();return copy.textContent.trim()}
 const origin=window.origin
 const urlOf=doc=>{
  const url=new URL(doc.URL);url.search='';url.hash='';url.username='';url.password=''
  return url.href
 }
 visit(document,[],[])
 return {page:{title:document.title||'Questionnaire',url:urlOf(document),fields,unsupported,skippedFrames},targets}

 function visit(doc,path,ancestors){
  // Full URLs and DOM references stay in the isolated world. Redacted URLs
  // alone cannot distinguish navigation between lookalike portal steps.
  const locationPath=[...ancestors,{doc,url:doc.URL}]
  const groups=new Map()
  const label=el=>(el.labels?.length?[...el.labels].map(cleanText).join(' '):el.getAttribute('aria-label')||(el.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>doc.getElementById(id)).filter(Boolean).map(cleanText).join(' ')||el.getAttribute('placeholder')||'').trim().slice(0,1000)
  for(const el of doc.querySelectorAll('input,textarea,select')) {
   if(el.matches('input[type=hidden],input[type=password],input[type=submit],input[type=button],input[type=reset],input[type=image],:disabled')||!el.getClientRects().length)continue
   const form=el.form,formId=form?(form.id||form.getAttribute('name')||'form-'+[...doc.forms].indexOf(form)):'document'
   const key=el.id||el.name
   if(!key){unsupported.push('Unnamed '+el.tagName.toLowerCase()+' field');continue}
   if((el.type==='radio'||el.type==='checkbox')&&el.name){
    const id=fieldId(formId,el.name),group=groups.get(id)
    if(group)group.push(el);else groups.set(id,[el])
   }else add([el],fieldId(formId,key))
  }
  for(const [id,items]of groups)add(items,id)
  if([...doc.querySelectorAll('*')].some(el=>el.shadowRoot))unsupported.push('Shadow-root fields require a supported capture adapter')

  const children=[]
  for(const host of doc.querySelectorAll('iframe,frame')){
   if(!host.getClientRects().length||doc.defaultView.getComputedStyle(host).visibility!=='visible')continue
   const child=host.contentDocument
   if(!child||child.defaultView?.origin!==origin){skippedFrames++;continue}
   const url=urlOf(child),source=new URL(url)
   const blank=url==='about:blank'&&!host.hasAttribute('srcdoc')&&(!host.getAttribute('src')||host.src==='about:blank')
   const sameOriginPage=['http:','https:'].includes(source.protocol)&&source.origin===origin
   if(!sameOriginPage&&url!=='about:srcdoc'&&!blank){skippedFrames++;continue}
   const key=host.id.trim()?'id:'+host.id.trim():host.name.trim()?'name:'+host.name.trim():''
   children.push({child,key,url})
  }
  for(const [index,{child,key,url}]of children.entries()){
   // A unique named frame survives reordering. For unnamed frames, require
   // a unique URL as well as the same position among accessible siblings.
   if(key?children.some((other,i)=>i!==index&&other.key===key):children.some((other,i)=>i!==index&&other.url===url)){
    unsupported.push('Ambiguous embedded frame; use unique frame IDs or names.');continue
   }
   if(path.length===8||key.length>200||url.length>2000||/[\x00-\x1f\x7f]/.test(key)){
    unsupported.push('Embedded frame identifier, URL or nesting exceeds capture bounds.');continue
   }
   visit(child,[...path,{key:key||'index:'+index,url}],locationPath)
  }

  function add(items,localId){
   localId=localId.trim()
   const id=path.length?JSON.stringify([path.map(frame=>frame.key),localId]):localId
   if(targets.has(id)){unsupported.push('Ambiguous field '+id);return}
   const el=items[0],legendNode=el.closest('fieldset')?.querySelector('legend'),legend=legendNode?cleanText(legendNode):''
   const section=(legend||doc.querySelector('h1')?.textContent||'').trim().slice(0,300)
   let type='text',options=[]
   if(el.tagName==='SELECT'){type=el.multiple?'multi-select':'choice';options=[...el.options].filter(o=>!o.disabled&&!o.parentElement?.disabled).map(o=>({value:o.value,label:o.label}))}
   else if(el.type==='radio'||el.type==='checkbox'){
    type=el.type==='radio'?'choice':items.length===1?'yes/no':'multi-select'
    options=type==='yes/no'?[{value:'true',label:label(el)+' checked'},{value:'false',label:label(el)+' unchecked'}]:items.map(o=>({value:o.value,label:label(o)}))
   }else if(el.type==='file')type='file'
   else if(!['text','email','url','tel','search','textarea'].includes(el.type)){unsupported.push('Unsupported '+el.type+' field '+id);return}
   const question=items.length>1?legend||label(el):label(el)
   if(!question||new Set(options.map(o=>o.value)).size!==options.length){unsupported.push('Missing label or ambiguous options '+id);return}
   const field={id,label:question,type,section,options,required:items.some(o=>o.required),multiple:!!el.multiple,accept:el.type==='file'?el.accept.slice(0,500):'',...(path.length?{frame:path,control:el.type}:{})}
   fields.push(field);targets.set(id,{field,items,locationPath})
  }
 }
}

// Resolve the targets and verify their structure together, in a fresh scan
// after the network requests. Native setters run synchronously without events.
function applyPortalPlan(plan,scanId){
 if(!pendingPortalScan||pendingPortalScan.scanId!==scanId)return {error:'Fill scan expired; scan the page again.',results:[]}
 const scanned=pendingPortalScan.targets
 pendingPortalScan=undefined
 const report=[]
 // Browser scripting arguments may reorder object keys during serialization.
 const signature=field=>JSON.stringify([field.id,field.label,field.type,field.section,field.required,field.multiple,field.accept,field.options.map(option=>[option.value,option.label]),field.frame?.map(frame=>[frame.key,frame.url]),field.control])
 const {page,targets}=portalStructure()
 if(page.unsupported.length||page.url!==plan.page.url)return {error:'Page changed; re-capture and review.',results:[]}
 for(const item of plan.results){
  if(item.state!=='ready'){report.push({id:item.id,state:'refused',reason:item.reason});continue}
  const target=targets.get(item.id),before=scanned.get(item.id)
  if(!target||!before||signature(target.field)!==signature(item.field)||!samePortalTarget(before,target)){report.push({id:item.id,state:'refused',reason:'Field changed after approval scan.'});continue}
  const {field,items}=target,el=items[0],view=el.ownerDocument.defaultView
  if(field.type==='file'){
   if(!item.document||typeof item.bytes!=='string'){report.push({id:item.id,state:'refused',reason:'Approved document bytes unavailable.'});continue}
   const bytes=Uint8Array.from(atob(item.bytes),c=>c.charCodeAt(0)),transfer=new view.DataTransfer()
   transfer.items.add(new view.File([bytes],item.document.filename,{type:item.document.media_type}));el.files=transfer.files
  }else if(field.type==='text'){
   Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?view.HTMLTextAreaElement.prototype:view.HTMLInputElement.prototype,'value').set.call(el,item.value)
  }else if(el.tagName==='SELECT'){
   const values=field.type==='multi-select'?JSON.parse(item.value):[item.value]
   for(const option of el.options)option.selected=values.includes(option.value)
  }else if(field.type==='yes/no')el.checked=item.value==='true'
  else {const values=field.type==='multi-select'?JSON.parse(item.value):[item.value];for(const control of items)control.checked=values.includes(control.value)}
  report.push({id:item.id,state:'filled'})
 }
 return {results:report,skippedFrames:page.skippedFrames}
}

function samePortalTarget(before,current){
 return before.items.length===current.items.length&&before.items.every((el,i)=>el===current.items[i])
  &&before.locationPath.length===current.locationPath.length&&before.locationPath.every(({doc,url},i)=>{
   const currentLocation=current.locationPath[i]
   return doc===currentLocation.doc&&url===currentLocation.url
  })
}
