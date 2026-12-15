import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const apiTarget = process.env.REVISAR_API ?? 'http://127.0.0.1:47321'

export default defineConfig({
  root,
  base: '/',
  plugins: [react()],
  css: { postcss: root },
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 8000,
    rollupOptions: {
      output: {
        manualChunks: id => (id.includes('/node_modules/monaco-editor/') ? 'monaco' : undefined),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        configure: proxy => {
          proxy.on('proxyReq', request => request.removeHeader('origin'))
        },
      },
    },
  },
})
