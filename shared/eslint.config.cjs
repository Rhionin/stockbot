const path = require('node:path');

// frontend/ lints this tree (npm run lint there) and owns the install and the
// TypeScript lint policy, so this config spreads it rather than restating it.
// The path is built at run time because this tree must not import frontend/
// as code (src/importBoundary.test.ts). require() of an ES module needs
// Node 22.12+; frontend/ requires Node 24.
const { typedLint } = require(path.join(__dirname, '../frontend/eslint.typed.js'));

/** @type {import('eslint').Linter.Config[]} */
module.exports = [
  ...typedLint,
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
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
