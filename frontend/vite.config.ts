/// <reference types="vitest/config" />
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = dirname(fileURLToPath(import.meta.url))
const shared = resolve(root, '../shared')
const ui = resolve(root, '../ui/src')

// Shared UI in ../ui/src is written against React Native and rendered here by
// react-native-web (ADR-004). Files there resolve bare imports from this
// package's node_modules, and a `.web` file wins over its native twin.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@stockbot/shared': shared,
      '@stockbot/ui': ui,
      'react-native': resolve(root, 'node_modules/react-native-web'),
    },
    dedupe: ['react', 'react-dom', 'react-native-web'],
    extensions: ['.web.tsx', '.web.ts', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
  },
  server: {
    fs: {
      allow: [resolve(root, '..')],
    },
    proxy: {
      '/api': {
        target: process.env['VITE_API_PROXY_TARGET'] ?? 'http://127.0.0.1:8080',
      },
      '/brand': {
        target: process.env['VITE_API_PROXY_TARGET'] ?? 'http://127.0.0.1:8080',
      },
    },
  },
  test: {
    include: ['./src/**/*.test.{ts,tsx}', '../shared/**/*.test.{ts,tsx}', '../ui/src/primitives/**/*.test.{ts,tsx}', '../ui/src/theme/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    // A vi.stubGlobal or vi.stubEnv ends with its test. Without this, a stub
    // (a reduced-motion matchMedia, a fetch mock) leaks into whichever test
    // runs next, and the suite only passes in its current file order.
    unstubGlobals: true,
    unstubEnvs: true,
    server: {
      deps: {
        inline: ['react-native-web'],
      },
    },
    coverage: {
      allowExternal: true,
      include: ['src/**/*.{ts,tsx}', '../shared/**/*.{ts,tsx}', '../ui/src/primitives/**/*.{ts,tsx}', '../ui/src/theme/**/*.{ts,tsx}'],
      exclude: ['../shared/**/*.test.{ts,tsx}', '../ui/**/*.test.{ts,tsx}'],
    },
  },
})
