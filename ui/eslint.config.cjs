const path = require('node:path');

// frontend/ lints this tree (npm run lint there) and owns the install and the
// TypeScript lint policy, so this config spreads it rather than restating it.
// The path is built at run time because this tree must not import frontend/
// as code (src/importBoundary.test.ts). require() of an ES module needs
// Node 22.12+; frontend/ requires Node 24.
const { typedLint } = require(path.join(__dirname, '../frontend/eslint.typed.js'));

/** @type {import('eslint').Linter.Config[]} */
module.exports = [
  {
    ignores: ['node_modules/**'],
  },
  ...typedLint,
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          {
            regex: '(^|/)frontend(/|$)',
            message: '@stockbot/ui may only import @stockbot/shared from this repo.',
          },
        ],
      }],
    },
  },
];
