import tseslint from 'typescript-eslint'
import { defineConfig } from 'eslint/config'

// The one TypeScript lint policy for frontend/, shared/ and ui/. shared/ and
// ui/ keep their own eslint.config.cjs (ESLint uses the nearest config file),
// and each of them spreads this list so the three trees cannot drift apart.
// Spread it after `js.configs.recommended`: the preset turns off the base
// rules (no-undef, no-unused-vars) that TypeScript already covers.
//
// strictTypeChecked is the type-aware preset: no-explicit-any and the
// no-unsafe-* family keep `any` out, no-non-null-assertion bans `!`,
// ban-ts-comment bans @ts-ignore, and no-floating-promises and
// no-misused-promises catch dropped async work.
export const typedLint = defineConfig([
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        // Every linted file must be in one of these projects. A file that is in
        // none fails the lint run, so a new folder cannot escape type checking.
        project: [
          './tsconfig.app.json',
          './tsconfig.test.json',
          './tsconfig.e2e.json',
          './tsconfig.node.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        ignoreRestSiblings: true,
      }],
      // `onClick={async () => …}` is the React idiom: React ignores the returned
      // promise. Async functions are still rejected everywhere else a void
      // callback is expected.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      // Style preferences in the strict preset, not type safety. They fire on
      // idiomatic React and test code (`onClick={() => fn()}`, `${count}`).
      '@typescript-eslint/no-confusing-void-expression': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-base-to-string': 'off',
      '@typescript-eslint/require-await': 'off',
    },
  },
  {
    // `getByRole(…)!` and `locator.first()!` are the Testing Library and
    // Playwright idiom, and a wrong one fails the test it sits in. Application
    // code gets no such exemption.
    files: ['**/*.test.{ts,tsx}', '**/e2e/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    // Config files and scripts are plain JavaScript outside every tsconfig.
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
])
