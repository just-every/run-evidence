import {promiseJourney} from './helpers/promise-journey.mjs'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {browserBridge} from './helpers/browser-bridge.mjs'
import {socReport} from './helpers/pdf-fixture.mjs'
import {runtime} from './helpers/runtime.mjs'
// Run the trust flow alone or as part of the complete review browser journey.
process.env.RER_SERVER_JOURNEY='1'
import {userInfo} from 'node:os'
import {trustJourney,trustRuntime} from './helpers/trust-journey.mjs'
import {engagementBrowser} from './helpers/engagement-browser.mjs'
// Browser drivers always use the real account home, including isolated runners.
process.env.HOME=userInfo().homedir
await restrictedReportsInBrowser()
const app=await trustRuntime()
try{await trustJourney(app,{browserProof:engagementBrowser})}finally{await app.close()}

const promises=await trustRuntime();try{await promiseJourney(promises,{browserProof:engagementBrowser})}finally{await promises.close()}

async function restrictedReportsInBrowser() {
 const app=await runtime(),bytes=socReport()
 let bridge
 try {
  const cookie=await app.signin()
  const send=(path,body)=>app.fetch(path,{method:'POST',headers:{origin:app.origin,'content-type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await send('/api/trust/settings',{postal_address:'80 Test Street',notice_days:30,public_enabled:true})).status,200)
  const control=await app.fetch('/app/controls',{method:'POST',headers:{origin:app.origin,'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({name:'Assurance report',group:'Access',proof:'Auditor report',cadence:'annual'})})
  assert.equal(control.status,303)
  const upload=new FormData()
  upload.set('source','Independent CPA report')
  upload.set('covered_from','2026-01-01')
  upload.set('covered_to','2026-03-31')
  upload.set('file',new File([bytes],'soc2.pdf',{type:'application/pdf'}))
  const receipt=await app.fetch(control.headers.get('location')+'/uploads',{method:'POST',headers:{origin:app.origin},body:upload})
  assert.equal(receipt.status,303)
  bridge=await browserBridge(app,'trust-reports')
  for(const width of [1440,390]) {
   const owner=await bridge.context(width,cookie),visitor=await bridge.context(width)
   try {
    const title='SOC 2 Type II report '+width,email='buyer-'+width+'@prospect.test'
    const management=await owner.newPage(),prospect=await visitor.newPage()
    assert.equal((await management.goto(bridge.origin+'/app/trust/reports')).status(),200)
    await management.getByLabel('Public report title').fill(title)
    await management.getByLabel('Exact PDF receipt').selectOption(receipt.headers.get('location').split('/').at(-1))
    await management.getByRole('button',{name:'Publish restricted report'}).click()
    await management.getByRole('cell',{name:title,exact:true}).first().waitFor()
    await bridge.capture(management,'restricted-report-listing')
    assert.equal((await prospect.goto(bridge.origin+'/trust')).status(),200)
    await prospect.getByRole('link',{name:'Request access to '+title,exact:true}).click()
    await bridge.capture(prospect,'report-access-request')
    await prospect.getByLabel('Work email').fill(email)
    await prospect.getByLabel('Company').fill('Prospect Company')
    await prospect.getByLabel('Reason for requesting this report').fill('Supplier review')
    await prospect.getByRole('button',{name:'Submit access request'}).click()
    const code=await prospect.getByLabel('Request code').inputValue()
    await management.reload()
    const request=management.getByRole('row').filter({hasText:email})
    await request.getByLabel('Expiry date (UTC)').fill('2026-10-12')
    await request.getByLabel('Approval reason').fill('Reviewed recipient')
    await request.getByRole('button',{name:'Approve and issue link'}).click()
    const link=await management.locator('a[href*="/download/"]').getAttribute('href')
    assert.ok(link)
    assert.equal((await prospect.goto(bridge.origin+new URL(link).pathname)).status(),200)
    await prospect.getByLabel('Private request code').fill(code)
    const received=prospect.waitForEvent('download')
    await prospect.getByRole('button',{name:'Download original PDF'}).click()
    assert.deepEqual(await readFile(await (await received).path()),bytes)
   } finally {
    await owner.close()
    await visitor.close()
   }
  }
  console.log('PASS TRUST-001 browser request, owner approval and original PDF download at desktop and mobile widths')
 } finally {
  await bridge?.close()
  await app.close()
 }
}
