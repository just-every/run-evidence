import assert from 'node:assert/strict'

export async function retryCameraUpload(page, requirementURL, yesterday, sourceText, original, capture) {
 const source=page.getByLabel('Source',{exact:true})
 const storeProof=page.getByRole('button',{name:'Store proof & issue receipt'})
 const camera=page.getByLabel('Take photo',{exact:true})
 assert.equal(await camera.getAttribute('accept'),'image/*')
 assert.equal(await camera.getAttribute('capture'),'environment')
 const sensitivity=page.getByLabel('Sensitivity',{exact:true})
 const effective=page.getByLabel(/^Effective date/)
 await sensitivity.selectOption('sensitive')
 await effective.fill(yesterday)
 await camera.setInputFiles({name:'oversized-photo.png',mimeType:'image/png',buffer:Buffer.alloc(10*1024*1024+1)})
 const uploadURL=requirementURL+'/uploads'
 const [refusal]=await Promise.all([
  page.waitForResponse(response=>response.url()===uploadURL && response.request().method()==='POST'),
  storeProof.click(),
 ])
 assert.equal(refusal.status(),413)
 const alert=page.getByRole('alert')
 await alert.waitFor()
 assert.match(await alert.textContent(),/File exceeds 10 MiB.*take a photo again/i)
 assert.equal(await source.inputValue(),sourceText)
 assert.equal(await sensitivity.inputValue(),'sensitive')
 assert.equal(await page.getByLabel('Covered from (UTC)',{exact:true}).inputValue(),yesterday)
 assert.equal(await page.getByLabel('Covered through (UTC)',{exact:true}).inputValue(),yesterday)
 assert.equal(await effective.inputValue(),yesterday)
 assert.equal(await camera.inputValue(),'')
 assert.equal(await page.locator('.receipt-row').count(),0,'A refused photo creates no receipt')
 await capture(page,'390-photo-retry')
 await camera.setInputFiles({name:'access-review.png',mimeType:'image/png',buffer:original})
}

export async function assertPhotoReceipt(context, requirementURL, receiptId, ownerName, sourceText) {
 const requirement=new URL(requirementURL)
 const response=await context.request.get(requirement.origin+'/api/receipts/'+receiptId)
 assert.equal(response.status(),200)
 const receipt=await response.json()
 assert.equal(receipt.filename,'access-review.png')
 assert.equal(receipt.requirement_id,requirement.pathname.split('/').at(-1))
 assert.equal(receipt.origin,'manually-asserted')
 assert.equal(receipt.added_by_name,ownerName)
 assert.equal(receipt.source,sourceText)
}
