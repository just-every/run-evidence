import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { demoSockets } from './src/modules/demo/vite.mjs'
import { validateBusinessProfile } from './src/business-profile.ts'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }

// `vite dev` serves only the folders the app is built from (and what they
// import), never the rest of the checkout: not rer's private folders (the dev
// key, installer state), export archives, settings or local data.
const server = { fs: { allow: ['src', 'public', 'node_modules'], deny: ['**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer'] } }

function loadBusinessProfile() {
 let raw: string
 try {
  raw = readFileSync(new URL('./business.local.json', import.meta.url), 'utf8')
 } catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
  throw new Error('Cannot read business.local.json.')
 }
 let profile: unknown
 try { profile = JSON.parse(raw) } catch { throw new Error('Invalid JSON in business.local.json.') }
 return validateBusinessProfile(profile)
}

export default defineConfig(({ command, isPreview }) => {
 const business = loadBusinessProfile()
 return { server, define: { __EVIDENCE_BUSINESS_PROFILE__: JSON.stringify(business) }, plugins: [demoSockets(), cloudflare({ inspectorPort: false, viteEnvironment: { name: 'ssr' }, persistState: { path: process.env.RER_STATE_DIR ?? '.wrangler/state' }, ...(command === 'serve' && !isPreview ? { config: serve } : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}) }), tanstackStart(), react()] }
})
