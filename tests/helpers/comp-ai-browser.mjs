import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compAIPdfOnly } from '../fixtures/comp-ai/pdf-only.mjs'

export async function compAIBrowserJourney(page, origin, width, capture) {
 const compAI = width === 390 ? compAIPdfOnly() : await readFile(new URL('../fixtures/comp-ai/atelier-nord-export.zip', import.meta.url))
 await page.goto(origin+'/app/import')
 await page.getByLabel('Auditor evidence ZIP', { exact: true }).setInputFiles({ name: 'comp-ai.zip', mimeType: 'application/zip', buffer: compAI })
 await page.getByRole('button', { name: 'Check Comp AI ZIP and review', exact: true }).click()
 await page.getByRole('heading', { name: 'Review Comp AI move-in', exact: true }).waitFor()
 assert.match(await page.locator('main').innerText(), width === 390 ? /unexpected\.txt/ : /Structured run records omit/)
 await capture(page, `${width}-comp-ai-reconciliation`)
 await page.getByRole('button', { name: 'Save review for approval', exact: true }).click()
 await page.getByRole('checkbox', { name: /I reviewed the reconciliation/ }).check()
 await page.getByRole('button', { name: 'Approve and import', exact: true }).click()
 await page.getByRole('heading', { name: 'Durable import journal' }).waitFor()
 assert.match(await page.locator('main').innerText(), /completed/)
 await page.locator('.import-reconciliation').getByRole('link', { name: 'Original exhibits' }).click()
 const compRecords = page.locator('.import-records')
 await compRecords.waitFor()
 assert.match(await compRecords.innerText(), width === 390 ? /100%/ : /automation raw JSON/)
 await capture(page, `${width}-comp-ai-records`)
 await page.getByRole('checkbox', { name: /Unlink this import/ }).check()
 await page.getByRole('button', { name: 'Undo imported additions', exact: true }).click()
 assert.match(await page.locator('main').innerText(), /undone/)
}
