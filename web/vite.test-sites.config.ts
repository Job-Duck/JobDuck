import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { type Plugin, defineConfig } from 'vite'
import { DEFAULT_TEST_SITES_PORT } from '../scripts/lib/dev-ports.ts'

const ENTRY_HTML = 'test-sites.html'
const SERVED_HTML = 'index.html'
const testSitesTarget = process.env.JOBDUCK_TEST_SITES_TARGET ?? `http://127.0.0.1:${DEFAULT_TEST_SITES_PORT}`
const siteApiPath = '^/[^/]+/api(/|$)'

const testSitesEntry = (): Plugin => ({
  name: 'test-sites-entry',
  enforce: 'post',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.method === 'GET' && req.headers.accept?.includes('text/html')) req.url = `/${ENTRY_HTML}`
      next()
    })
  },
  generateBundle(_options, bundle) {
    const entry = bundle[ENTRY_HTML]
    if (entry) entry.fileName = SERVED_HTML
  },
})

export default defineConfig({
  plugins: [react(), tailwindcss(), testSitesEntry()],
  base: '/',
  publicDir: false,
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    proxy: {
      '/api': { target: testSitesTarget },
      [siteApiPath]: { target: testSitesTarget },
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, '../test-sites/public'),
    emptyOutDir: true,
    rolldownOptions: {
      input: path.resolve(import.meta.dirname, ENTRY_HTML),
    },
  },
})
