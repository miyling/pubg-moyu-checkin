import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig(() => {
  const isNodeBuild = process.env.BUILD_TARGET === 'node'
  return {
    plugins: isNodeBuild
      ? [react(), tailwindcss()]
      : [react(), tailwindcss(), cloudflare()],
    build: isNodeBuild
      ? { outDir: 'dist/client', emptyOutDir: true }
      : undefined,
  }
})
