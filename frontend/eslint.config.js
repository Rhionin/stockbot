import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import { masterSharedUiSrcFiles } from './eslint.master-shared-ui-files.mjs'
import { typedLint } from './eslint.typed.js'

// ESLint's base path is the directory of the config file it loads. shared/
// is outside this package, so repo-root eslint.config.mjs loads this export
// with the repo as the base path. Relative imports inside shared/ do not
// match the frontend or mobile segments.
export const sharedLintConfig = defineConfig([
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          {
            regex: '(^|/)frontend(/|$)',
            message: 'Shared code cannot import the web app.',
          },
          {
            regex: '(^|/)mobile(/|$)',
            message: 'Shared code cannot import the phone app.',
          },
        ],
      }],
    },
  },
  ...typedLint,
])

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          regex: '(^|/)mobile(/|$)',
          message: 'The web app cannot import the phone app. Shared code lives in @stockbot/shared.',
        }],
      }],
    },
  },
  {
    files: masterSharedUiSrcFiles,
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{
          name: '@mantine/core',
          message: 'On master this file uses @stockbot/ui/primitives; do not reintroduce @mantine/core here.',
        }],
        patterns: [{
          regex: '(^|/)mobile(/|$)',
          message: 'The web app cannot import the phone app. Shared code lives in @stockbot/shared.',
        }],
      }],
    },
  },
  ...typedLint,
])
