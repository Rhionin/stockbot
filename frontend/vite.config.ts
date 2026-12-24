/// <reference types="vitest/config" />
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = dirname(fileURLToPath(import.meta.url))
const shared = resolve(root, '../shared')
const ui = resolve(root, '../ui/src')
// The e2e run (the dev server, or the CI build with E2E_PREBUILT_WEB) reads synthetic weeks so the
// specs never depend on the real notes; the production bundle never includes the fixtures.
const e2eReleaseNotes = resolve(root, 'e2e/fixtures/release-notes')
const releaseNotes = process.env['RELEASE_NOTES_DIR'] ?? (process.env['E2E_PREBUILT_WEB'] === '1' ? e2eReleaseNotes : resolve(root, '../docs/release-notes'))

// Shared UI in ../ui/src is written against React Native and rendered here by
// react-native-web (ADR-004). Files there resolve bare imports from this
// package's node_modules, and a `.web` file wins over its native twin.
// The identity of this bundle, stamped by the Docker build. The menu shows it
// instead of asking the server, so it always names the code the page is running
// even when a newer server has since been deployed. Unset (dev, tests) leaves
// the fields empty and the menu falls back to /api/build.
const bundleBuild = {
  commit: process.env['BUILD_COMMIT'] ?? '',
  committedAt: process.env['BUILD_COMMIT_TIME'] ?? '',
  version: process.env['BUILD_VERSION'] ?? '',
  subject: Buffer.from(process.env['BUILD_SUBJECT_B64'] ?? '', 'base64').toString('utf8'),
}

export default defineConfig({
  plugins: [react()],
  define: {
    __BUNDLE_BUILD__: JSON.stringify(bundleBuild),
  },
  build: {
    // A small note would be inlined as a data: URL; notes stay files so they are fetched (and stubbed in e2e) like any asset.
    assetsInlineLimit: (file) => (file.endsWith('.md') ? false : undefined),
  },
  resolve: {
    alias: {
      '@stockbot/shared': shared,
      '@stockbot/ui': ui,
      '@release-notes': releaseNotes,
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
