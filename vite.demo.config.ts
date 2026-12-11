import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const demoClient = fileURLToPath(new URL('./src/demo/client.ts', import.meta.url))

/**
 * Redirects every import of the Supabase client to the fixture-backed stub.
 *
 * This runs at resolve time, so `npm run build` — which uses the normal
 * vite.config.ts — cannot contain the fixtures or the stub. That matters: demo
 * data must never be one environment variable away from production.
 */
function demoClientPlugin(): Plugin {
  return {
    name: 'luba-demo-supabase',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || importer.includes('/src/demo/')) return null
      // './supabase', '../lib/supabase', '../../lib/supabase' — the three shapes
      // the app uses, and nothing else.
      if (!/^(\.{1,2}\/)+(lib\/)?supabase$/.test(source)) return null
      return demoClient
    },
  }
}

export default defineConfig({
  plugins: [react(), demoClientPlugin()],
  server: {
    port: 5173,
    host: true,
    // The workspace preview serves the app from a proxied host name.
    allowedHosts: true,
  },
})
