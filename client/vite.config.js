import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { join } from 'node:path'
import { clientPort, gatewayPort, host, root } from '../server/src/config/env.js'

const target = 'http://' + host + ':' + gatewayPort
export default defineConfig({
  root: join(root, 'client'),
  plugins: [react()],
  server: {
    host, port: clientPort, strictPort: true,
    fs: { allow: [join(root, 'client'), join(root, 'node_modules')] },
    proxy: { '^/api(?:/|$)': target, '^/gateway(?:/|$)': target }
  },
  build: { rollupOptions: { output: { manualChunks: { charts: ['recharts'] } } } }
})
