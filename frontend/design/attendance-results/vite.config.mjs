import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const path = relative => fileURLToPath(new URL(relative, import.meta.url))

export default defineConfig({
  root: path('./'),
  base: './',
  plugins: [react()],
  publicDir: false,
  css: { postcss: path('../../') },
  build: { outDir: path('../../dist-phone/design/attendance-results'), emptyOutDir: true },
})
