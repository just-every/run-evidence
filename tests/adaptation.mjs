import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runtime } from './helpers/runtime.mjs'

process.env.RER_SERVER_JOURNEY = '1'
const profileDirectory = 'examples/harbour-and-vine'
const app = await runtime({ profileDirectory })
let restored
const create = (app, name, venue, cadence = 'weekly') =>
 app.fetch('/app/controls', {
  method: 'POST',
  headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ name, group: 'Operations', proof: 'Signed log', cadence, initial_scope: venue }),
 })
const search = async (app, query, date = '') => {
 const response = await app.fetch('/api/desk?q=' + encodeURIComponent(query) + date)
 assert.equal(response.status, 200)
 return (await response.json()).requirements
}

try {
 const firstLobby = await (await app.fetch('/')).text()
 assert.match(firstLobby, /Finish setup · Harbour &amp; Vine/)
 assert.match(firstLobby, /href="\/installation-theme.css"/)
 const signIn = await (await app.fetch('/signin')).text()
 assert.match(signIn, /Harbour &amp; Vine/)
 assert.match(signIn, /href="\/installation-theme.css"/)
 const theme = await app.fetch('/installation-theme.css')
 assert.equal(theme.status, 200)
 assert.match(theme.headers.get('content-type'), /^text\/css/)
 assert.match(await theme.text(), /@import url\("\/rer-theme\.css"\);\s+:root\{--rer-accent:#6B253F;--rer-accent-text:#ffffff\}/)
 assert.equal((await app.fetch('/api/desk?q=fitzroy')).status, 401)
 await app.signin()
 const lobby = await (await app.fetch('/')).text()
 assert.match(lobby, /Harbour &amp; Vine keeps cellar, service and bottle shop records/)
 const desk = await (await app.fetch('/app')).text()
 assert.match(desk, /Proof desk · Harbour &amp; Vine/)
 assert.match(desk, /--rer-brand-accent:#6B253F/)
 assert.match(desk, /Keep weekly sign-offs/)
 assert.match(desk, /Venue<select name="initial_scope">/)
 assert.match(desk, /<option selected>weekly<\/option>/)
 assert.equal((await create(app, 'Unlisted venue', 'Elsewhere')).status, 400)
 assert.deepEqual(await search(app, ''), [])

 assert.equal((await create(app, 'Cellar temperatures', 'Fitzroy')).status, 303)
 assert.equal((await create(app, 'Stock variance', 'Carlton', 'monthly')).status, 303)
 const [fitzroy] = await search(app, 'FITZROY')
 assert.equal(fitzroy.control_name, 'Cellar temperatures')
 assert.deepEqual(fitzroy.scope, ['Fitzroy'])
 assert.equal(fitzroy.cadence, 'weekly')
 const [carlton] = await search(app, 'carlton')
 assert.equal(carlton.cadence, 'monthly')
 const filtered = await (await app.fetch('/app?q=fitzroy')).text()
 assert.match(filtered, /Venue: Fitzroy/)
 assert.doesNotMatch(filtered, /Stock variance/)

 const exportPath = '/api/controls/' + fitzroy.control_id + '/export'
 assert.deepEqual((await (await app.fetch(exportPath)).json()).scope, ['Fitzroy'])
 const upload = new FormData()
 upload.set('file', new File(['Signed cellar log'], 'cellar-log.txt'))
 upload.set('source', 'Fitzroy duty manager')
 upload.set('covered_from', '2026-10-05')
 upload.set('covered_to', '2026-10-11')
 const uploaded = await app.fetch('/app/requirements/' + fitzroy.id + '/uploads', {
  method: 'POST', headers: { origin: app.origin }, body: upload,
 })
 assert.equal(uploaded.status, 303)
 const receiptPath = uploaded.headers.get('location').replace('/app/', '/api/')
 const receipt = await (await app.fetch(receiptPath)).json()
 await app.clock('2026-10-12T12:00:00Z')
 const scopePath = '/api/controls/' + fitzroy.control_id + '/scope'
 const updateScope = (action, reason) => app.fetch(scopePath, {
  method: 'POST',
  headers: { origin: app.origin, 'content-type': 'application/json' },
  body: JSON.stringify({ asset: 'Fitzroy', action, reason }),
 })
 assert.equal((await updateScope('removed', 'Cellar moved')).status, 200)
 assert.equal((await updateScope('added', 'Temporary Fitzroy handover')).status, 200)
 assert.equal((await updateScope('removed', 'Handover completed')).status, 200)
 assert.deepEqual(await search(app, 'fitzroy'), [])
 assert.equal((await search(app, 'fitzroy', '&date=2026-10-11')).length, 1)
 const reportPath = '/api/controls/' + fitzroy.control_id + '/report?from=2026-10-10&to=2026-10-12'
 const report = await (await app.fetch(reportPath)).json()
 assert.deepEqual(report.changes.map(row => [row.asset, row.action, row.reason, row.actor_name]), [
  ['Fitzroy', 'added', 'Selected when creating the control.', 'Evidence owner'],
  ['Fitzroy', 'removed', 'Cellar moved', 'Evidence owner'],
  ['Fitzroy', 'added', 'Temporary Fitzroy handover', 'Evidence owner'],
  ['Fitzroy', 'removed', 'Handover completed', 'Evidence owner'],
 ])
 console.log('PASS adapted Lobby, desk, create, dated scope search and control JSON export')

 const archive = await app.fetch('/api/archive/export')
 const journal = await app.fetch('/api/archive/journal')
 assert.equal(archive.status, 200)
 assert.equal(journal.status, 200)
 const bytes = await archive.arrayBuffer()
 const archiveHeaders = { 'content-type': 'application/octet-stream', 'x-evidence-journal': JSON.stringify(await journal.json()) }
 restored = await runtime({ origin: 'http://127.0.0.1:8788', ownerEmail: 'recovery@example.test' })
 await restored.signin()
 assert.deepEqual(await search(restored, 'fitzroy'), [])
 assert.equal((await restored.fetch('/installation-theme.css')).status, 404)
 for (const dryRun of [true, false]) {
  const response = await restored.fetch('/api/archive/restore' + (dryRun ? '?dry-run=1' : ''), {
   method: 'POST',
   headers: { ...archiveHeaders, origin: restored.origin, 'x-evidence-confirm': 'restore' },
   body: bytes,
  })
  assert.equal(response.status, 200)
 }
 await restored.clock('2026-10-12T12:00:00Z')
 assert.equal((await search(restored, 'carlton'))[0].cadence, 'monthly')
 assert.equal((await search(restored, 'fitzroy', '&date=2026-10-11'))[0].cadence, 'weekly')
 assert.deepEqual((await (await restored.fetch(exportPath)).json()).scope, [])
 assert.deepEqual((await (await restored.fetch(reportPath)).json()).changes, report.changes)
 const download = await restored.fetch(receiptPath + '/download')
 assert.equal(download.status, 200)
 assert.equal(createHash('sha256').update(Buffer.from(await download.arrayBuffer())).digest('hex'), receipt.sha256)
 const generic = await (await restored.fetch('/app')).text()
 assert.match(generic, /<option selected>daily<\/option>/)
 assert.doesNotMatch(generic, /name="initial_scope"/)
 console.log('PASS archive and journal restore venue history, cadences and proof bytes into a generic installation')
} finally {
 await restored?.close()
 await app.close()
}
