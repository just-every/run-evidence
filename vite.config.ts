import { cloudflare } from '@cloudflare/vite-plugin'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { demoSockets } from './src/modules/demo/vite.mjs'
import { vendorOcrAssets, vendorOcrContentType } from './scripts/vendor-ocr-assets.mjs'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }

// `vite dev` serves only the folders the app is built from (and what they
// import), never the rest of the checkout: not rer's private folders (the dev
// key, installer state), export archives, settings or local data.
// Allow the MCP declaration and the collector SDK catalogue as exact files.
const server = { fs: { allow: ['src', 'public', 'node_modules', 'agent-surface.json', 'scripts/private-collector/ai-sdks.json'], deny: ['**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer'] } }

function vendorOcr(): Plugin {
 return {
  name: 'evidence-vendor-ocr',
  configureServer(server) {
   server.middlewares.use((request, response, next) => {
    const path = request.url?.split('?')[0].slice(1) ?? ''
    if (!Object.hasOwn(vendorOcrAssets, path)) return next()
    response.setHeader('Content-Type', vendorOcrContentType(path))
    response.end(readFileSync(vendorOcrAssets[path]))
   })
  },
  generateBundle() {
   if (this.environment.name !== 'client') return
   for (const [fileName, path] of Object.entries(vendorOcrAssets)) {
    this.emitFile({ type: 'asset', fileName, source: readFileSync(path) })
   }
  },
 }
}

export default defineConfig(({ command, isPreview }) => ({ server, plugins: [vendorOcr(), demoSockets(), cloudflare({ inspectorPort: false, viteEnvironment: { name: 'ssr' }, persistState: { path: process.env.RER_STATE_DIR ?? '.wrangler/state' }, ...(command === 'serve' && !isPreview ? { config: serve } : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}) }), tanstackStart(), react()] }))
