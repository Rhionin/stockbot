import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import { defineConfig } from 'eslint/config'

// A list item without a key, or keyed by its position, makes React reuse the
// wrong row when the list changes. A repeated key cannot be seen in the source;
// the Vitest setup turns React's warning about one into a failing test.
const missingKeyMessage = 'A list item needs a stable key from its data, such as an id.';
const positionKeyMessage = 'Do not key a list item by its position: use an id from its data.';

// esquery's :has cannot be limited to an element's own attributes, so a key
// on a nested child would count. Checking the first attribute slots by index
// is exact for any element with up to this many attributes.
const keyAttributeSlots = 16;
const ownKeyMissing = Array.from({ length: keyAttributeSlots }, (_, slot) =>
  `:not([openingElement.attributes.${slot}.name.name="key"])`).join('');
// A fragment written as <>...</> cannot carry a key at all.
const unkeyedItems = [`JSXElement${ownKeyMissing}`, 'JSXFragment'];

const listCallbacks = [
  'CallExpression[callee.property.name=/^(map|flatMap)$/] > :matches(ArrowFunctionExpression, FunctionExpression)',
  'CallExpression[callee.object.name="Array"][callee.property.name="from"] > :matches(ArrowFunctionExpression, FunctionExpression)',
];
const wrappers = ['', ' > ConditionalExpression', ' > LogicalExpression', ' > ConditionalExpression > ConditionalExpression', ' > LogicalExpression > LogicalExpression'];
const itemPaths = (callback) => wrappers.flatMap((wrapper) => [
  `${callback}${wrapper}`,
  `${callback} > BlockStatement > ReturnStatement${wrapper}`,
]);

const missingKeySelectors = [
  ...listCallbacks.flatMap(itemPaths),
  'CallExpression[callee.property.name="push"]',
].flatMap((path) => unkeyedItems.map((item) => `${path} > ${item}`));

// Exported so a test can run the real rule.
export const listKeyRule = ['error',
  ...missingKeySelectors.map((selector) => ({ selector, message: missingKeyMessage })),
  {
    selector: 'JSXAttribute[name.name="key"] > JSXExpressionContainer > Identifier[name=/^(i|j|idx|index)$/]',
    message: positionKeyMessage,
  },
  {
    selector: 'JSXAttribute[name.name="key"] > JSXExpressionContainer > TemplateLiteral > Identifier[name=/^(i|j|idx|index)$/]',
    message: positionKeyMessage,
  },
];

/** Ban raw HTML injection; use React children or a safe alternative (for example a data URL image). */
export const dangerouslySetInnerHTMLSelector = {
  selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
  message: 'Do not use dangerouslySetInnerHTML; render safe React children instead.',
};

/** Shared no-restricted-syntax selectors (list keys + innerHTML ban). */
export const noRestrictedSyntaxRule = ['error', ...listKeyRule.slice(1), dangerouslySetInnerHTMLSelector];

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
/** react-hooks rules enforced as error in every tree that spreads typedLint. */
export const reactHooksErrorRules = {
  'react-hooks/rules-of-hooks': 'error',
  'react-hooks/exhaustive-deps': 'error',
  'react-hooks/static-components': 'error',
  'react-hooks/use-memo': 'error',
  'react-hooks/preserve-manual-memoization': 'error',
  'react-hooks/incompatible-library': 'error',
  'react-hooks/immutability': 'error',
  'react-hooks/globals': 'error',
  'react-hooks/refs': 'error',
  'react-hooks/set-state-in-effect': 'error',
  'react-hooks/error-boundaries': 'error',
  'react-hooks/purity': 'error',
  'react-hooks/set-state-in-render': 'error',
  'react-hooks/unsupported-syntax': 'error',
  'react-hooks/config': 'error',
  'react-hooks/gating': 'error',
  'react-hooks/void-use-memo': 'error',
  'react-hooks/no-deriving-state-in-effects': 'error',
  'react-hooks/component-hook-factories': 'error',
  'react-hooks/capitalized-calls': 'error',
  'react-hooks/memoized-effect-dependencies': 'error',
  'react-hooks/exhaustive-effect-dependencies': 'error',
  'react-hooks/rule-suppression': 'error',
  'react-hooks/fbt': 'error',
};

const fixedWaitMessage = 'Do not wait on a timer: hold the request with holdRoute, use expect.poll or waitFor, or fake timers with vi.advanceTimersByTimeAsync.';

/** Fixed timer waits are banned in every test file, specs and Vitest alike. */
export const testRestrictedSyntax = [
  {
    selector: 'CallExpression[callee.name="setTimeout"]',
    message: fixedWaitMessage,
  },
  {
    selector: 'CallExpression[callee.object.name=/^(window|globalThis)$/][callee.property.name="setTimeout"]',
    message: fixedWaitMessage,
  },
];

/** Selectors only the Playwright specs are held to. */
export const e2eRestrictedSyntax = [
  {
    selector: 'CallExpression[callee.property.name="locator"][arguments.0.type="Literal"][arguments.0.value=/^[.#][A-Za-z_-]/]',
    message: 'Do not locate by CSS class or id: use getByRole, getByLabel or a data-ui locator.',
  },
  {
    selector: 'CallExpression[callee.property.name="waitForTimeout"]',
    message: 'Do not sleep: wait for a visible state with expect(locator) or expect.poll.',
  },
];

export const typedLint = defineConfig([
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      tseslint.configs.strictTypeChecked,
      reactHooks.configs.flat.recommended,
    ],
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
      ...reactHooksErrorRules,
      'no-restricted-syntax': noRestrictedSyntaxRule,
    },
  },
  {
    // Size and branching caps for application code. Offenders that existed when
    // the caps landed are recorded in eslint-suppressions.json; that file only
    // shrinks (npm run lint:prune). Split the function rather than suppress it.
    files: ['**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/e2e/**'],
    rules: {
      'max-lines-per-function': ['error', { max: 150, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 20],
    },
  },
  {
    // Specs find things the way a user does. A CSS class or id breaks on a
    // restyle without telling anyone, and a fixed sleep is either too slow or
    // flaky. The list-key and innerHTML bans are restated because a later
    // no-restricted-syntax entry replaces the earlier one.
    files: ['**/e2e/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...noRestrictedSyntaxRule.slice(1), ...testRestrictedSyntax, ...e2eRestrictedSyntax],
    },
  },
  {
    files: ['**/*.test.{ts,tsx}'],
    ignores: ['**/e2e/**'],
    rules: {
      'no-restricted-syntax': ['error', ...noRestrictedSyntaxRule.slice(1), ...testRestrictedSyntax],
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
