/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'

// Writes how much code each package adds to the build, for .github/scripts/bundle-size.mjs.
function bundleParts(): Plugin {
  return {
    name: 'bundle-parts',
    apply: 'build',
    generateBundle(_options, bundle) {
      const sizes = new Map<string, number>()
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue
        for (const [id, module] of Object.entries(file.modules)) {
          const name = /.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id)?.[1].replace('\\', '/') ?? 'this repository'
          sizes.set(name, (sizes.get(name) ?? 0) + module.renderedLength)
        }
      }
      mkdirSync('node_modules/.tmp', { recursive: true })
      writeFileSync('node_modules/.tmp/bundle-parts.json', JSON.stringify([...sizes].sort((a, b) => b[1] - a[1])))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), bundleParts()],
  test: {
    environment: 'jsdom',
    globals: true,
    // `npm run test:coverage` (CI) prints a summary for the app code; the tests are not counted.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx'],
      reporter: ['text-summary', 'text'],
    },
  },
})
