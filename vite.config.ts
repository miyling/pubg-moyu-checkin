import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig(() => {
  const isNodeBuild = process.env.BUILD_TARGET === 'node'
  const wranglerConfig = process.env.WRANGLER_CONFIG
  return {
    plugins: isNodeBuild
      ? [react(), tailwindcss()]
      : [
          react(),
          tailwindcss(),
          cloudflare(wranglerConfig ? { configPath: wranglerConfig } : undefined),
        ],
    build: isNodeBuild
      ? { outDir: 'dist/client', emptyOutDir: true }
      : undefined,
  }
})
