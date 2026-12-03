const path = require('node:path');

// frontend/ lints this tree (npm run lint there) and owns the install.
function resolveFromFrontend(moduleName) {
  try {
    return require(require.resolve(moduleName, {
      paths: [path.join(__dirname, '../frontend')],
    }));
  } catch {
    throw new Error(`${moduleName} is not installed; run npm ci in frontend/.`);
  }
}

const tsParser = resolveFromFrontend('@typescript-eslint/parser');

/** @type {import('eslint').Linter.Config[]} */
module.exports = [
  {
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
  },
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          {
            regex: '(^|/)frontend(/|$)',
            message: 'shared/ is a leaf and must not import app trees.',
          },
          {
            regex: '(^|/)ui(\\/|$)',
            message: 'shared/ must not import @stockbot/ui (use @stockbot/shared only).',
          },
          {
            regex: '\\.\\./ui(/|$)',
            message: 'shared/ must not import ui/ via a relative path.',
          },
        ],
      }],
    },
  },
];
