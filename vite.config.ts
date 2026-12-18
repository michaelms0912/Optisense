import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  base: './',
  optimizeDeps: { include: ['mediabunny'] },
  plugins: [
    react(),
    viteSingleFile(),
    {
      name: 'offline-policy',
      apply: 'build',
      transformIndexHtml: (html) => html.replace(/connect-src [^"]+/, "connect-src 'none'"),
    },
  ],
  worker: { format: 'iife' },
  build: { target: 'es2022', reportCompressedSize: false },
})
