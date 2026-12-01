import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runtime } from './helpers/runtime.mjs'

const example = JSON.parse(await readFile(new URL('../examples/saltmarsh-outdoor/trust.json', import.meta.url)))
const app = await runtime()
async function json(path, body, expected = 200) {
 const response = await (body === undefined ? app.fetch(path) : app.fetch(path, {
  method: 'POST', headers: { origin: app.origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
 }))
 assert.equal(response.status, expected, path)
 return response.json()
}
try {
 await app.signin()
 const { settings, category, update, subprocessor } = example
 const initial = await json('/api/trust')
 assert.equal(initial.settings.notice_days, 30)
 assert.equal(initial.settings.public_enabled, 0)
 assert.ok(initial.categories.every(row => row.slug !== category.slug))
 await json('/api/trust/settings', settings)
 await json('/api/trust/categories', category, 201)
 const saved = await json('/api/trust/updates', update, 201)
 const other = await json('/api/trust/updates', { ...update, category: 'security', title: 'Access log retention' }, 201)
 const list = await json('/api/trust')
 assert.deepEqual(list.categories.find(row => row.slug === category.slug), category)
 assert.equal(list.updates.find(row => row.id === saved.id).category, category.slug)
 for (const query of [category.name.toUpperCase(), category.slug, 'return labels']) {
  const matches = await json('/api/trust?q=' + encodeURIComponent(query))
  assert.deepEqual(matches.updates.map(row => row.id), [saved.id])
 }
 const page = await app.fetch('/app/trust?q=' + encodeURIComponent(category.name))
 assert.equal(page.status, 200)
 const html = await page.text()
 assert.ok(html.includes(update.title) && html.includes('Returns &amp; Refunds'))
 assert.ok(!html.includes(other.title))
 const exported = await json('/api/trust/updates/' + saved.id + '/export')
 assert.equal(exported.update.category, category.slug)
 assert.equal(exported.update.body, update.body)

 const mailBefore = app.messages.length
 assert.deepEqual((await json('/trust/feed?category=' + category.slug)).updates, [])
 await json('/api/trust/updates/' + saved.id + '/approve', { notify: false })
 await json('/api/trust/updates/' + saved.id + '/publish', { notify: false })
 const visitor = await app.fetch('/trust?category=' + category.slug, { headers: { cookie: '' } })
 assert.equal(visitor.status, 200)
 assert.match(await visitor.text(), /Returns &amp; Refunds/)
 assert.equal(app.messages.length, mailBefore)

 const short = await json('/api/trust/subprocessors', { ...subprocessor, effective_on: '2026-11-10' }, 400)
 assert.match(short.error, /45 days/)
 const notice = await json('/api/trust/subprocessors', { ...subprocessor, effective_on: '2026-11-25' }, 201)
 assert.equal(notice.change.notice_days, 45)
 assert.equal(notice.update.approved_at, null)
 assert.equal(app.messages.length, mailBefore)
 console.log('Saltmarsh category, search, export and 45-day notice passed through owner and visitor HTTP routes.')
} finally {
 await app.close()
}
