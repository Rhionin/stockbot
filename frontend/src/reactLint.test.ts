import { ESLint, Linter } from 'eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const frontendDir = path.resolve(import.meta.dirname, '..');

type TypedLintExports = {
  noRestrictedSyntaxRule: ['error', ...unknown[]];
  reactHooksErrorRules: Record<string, 'error'>;
};

async function typedLintPolicy(): Promise<TypedLintExports> {
  const path = '../eslint.typed.js';
  return import(/* @vite-ignore */ path) as Promise<TypedLintExports>;
}

const treeRoots = {
  frontend: frontendDir,
  shared: path.join(frontendDir, '../shared'),
  ui: path.join(frontendDir, '../ui'),
} as const;

function fixtureFile(tree: keyof typeof treeRoots, name: string): string {
  switch (tree) {
    case 'frontend':
      return path.join('src', name);
    case 'shared':
      return name;
    case 'ui':
      return path.join('src/primitives', name);
  }
}

async function snippetLintConfig() {
  const { noRestrictedSyntaxRule, reactHooksErrorRules } = await typedLintPolicy();
  return defineConfig([
    {
      files: ['**/*.{ts,tsx}'],
      extends: [reactHooks.configs.flat.recommended],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
      rules: {
        ...reactHooksErrorRules,
        'no-restricted-syntax': noRestrictedSyntaxRule,
      },
    },
  ]);
}

async function lintSnippet(tree: keyof typeof treeRoots, source: string, name: string) {
  const linter = new Linter();
  return linter.verify(source, await snippetLintConfig(), fixtureFile(tree, name));
}

function ruleErrors(messages: Linter.LintMessage[], ruleId: string) {
  return messages.filter((message) => message.ruleId === ruleId && message.severity === 2);
}

describe('react lint policy fixtures', () => {
  it('errors on rules-of-hooks in frontend/, shared/, and ui/', async () => {
    const source = `
      import { useState } from 'react';
      export function Bad({ cond }: { cond: boolean }) {
        if (cond) {
          useState(0);
        }
        return null;
      }
    `;
    for (const tree of ['frontend', 'shared', 'ui'] as const) {
      const messages = await lintSnippet(tree, source, 'hooks-fixture.tsx');
      expect(ruleErrors(messages, 'react-hooks/rules-of-hooks').length, tree).toBeGreaterThan(0);
    }
  });

  it('errors on exhaustive-deps in frontend/, shared/, and ui/', async () => {
    const source = `
      import { useEffect, useState } from 'react';
      export function Bad({ value }: { value: number }) {
        const [count, setCount] = useState(0);
        useEffect(() => {
          setCount(value);
        }, []);
        return null;
      }
    `;
    for (const tree of ['frontend', 'shared', 'ui'] as const) {
      const messages = await lintSnippet(tree, source, 'deps-fixture.tsx');
      expect(ruleErrors(messages, 'react-hooks/exhaustive-deps').length, tree).toBeGreaterThan(0);
    }
  });

  it('errors on dangerouslySetInnerHTML in frontend/, shared/, and ui/', async () => {
    const source = `
      export function Bad({ html }: { html: string }) {
        return <div dangerouslySetInnerHTML={{ __html: html }} />;
      }
    `;
    for (const tree of ['frontend', 'shared', 'ui'] as const) {
      const messages = await lintSnippet(tree, source, 'inner-html-fixture.tsx');
      expect(ruleErrors(messages, 'no-restricted-syntax').length, tree).toBeGreaterThan(0);
    }
  });
});

const enforcedHooksRules = [
  'react-hooks/static-components',
  'react-hooks/use-memo',
  'react-hooks/void-use-memo',
  'react-hooks/preserve-manual-memoization',
  'react-hooks/incompatible-library',
  'react-hooks/immutability',
  'react-hooks/globals',
  'react-hooks/refs',
  'react-hooks/set-state-in-effect',
  'react-hooks/no-deriving-state-in-effects',
  'react-hooks/error-boundaries',
  'react-hooks/purity',
  'react-hooks/set-state-in-render',
  'react-hooks/unsupported-syntax',
  'react-hooks/component-hook-factories',
  'react-hooks/capitalized-calls',
  'react-hooks/config',
  'react-hooks/gating',
  'react-hooks/memoized-effect-dependencies',
  'react-hooks/exhaustive-effect-dependencies',
  'react-hooks/rule-suppression',
  'react-hooks/fbt',
] as const;

// Installed rules left out on purpose, each with the reason.
const omittedHooksRules: Record<string, string> = {
  hooks: 'flags a property such as copy.useX as a hook',
  todo: 'compiler bail-out report, not a code mistake',
  invariant: 'compiler bail-out report, not a code mistake',
  syntax: 'compiler bail-out report, not a code mistake',
  'memo-dependencies': 'overlaps exhaustive-deps, which already covers useMemo and useCallback',
};

describe('react compiler rule fixtures', () => {
  const cases: Array<[string, string]> = [
    ['react-hooks/static-components', `
      export function Outer() {
        function Inner() { return <b />; }
        return <Inner />;
      }`],
    ['react-hooks/set-state-in-render', `
      import { useState } from 'react';
      export function Bad() {
        const [n, setN] = useState(0);
        setN(n + 1);
        return <b>{n}</b>;
      }`],
    ['react-hooks/purity', `
      export function Bad() {
        return <b>{Math.random()}</b>;
      }`],
    ['react-hooks/refs', `
      import { useRef } from 'react';
      export function Bad() {
        const ref = useRef(0);
        return <b>{ref.current}</b>;
      }`],
  ];
  it.each(cases)('errors on %s in frontend/, shared/, and ui/', async (ruleId, source) => {
    for (const tree of ['frontend', 'shared', 'ui'] as const) {
      const messages = await lintSnippet(tree, source, 'compiler-fixture.tsx');
      expect(ruleErrors(messages, ruleId).length, `${ruleId} ${tree}`).toBeGreaterThan(0);
    }
  });
});

describe('react-hooks rule coverage', () => {
  it('enforces or names every rule the installed plugin exports', async () => {
    const { reactHooksErrorRules } = await typedLintPolicy();
    const enforced = Object.keys(reactHooksErrorRules).map((id) => id.replace('react-hooks/', ''));
    const installed = Object.keys(reactHooks.rules);
    const unaccounted = installed.filter((id) => !enforced.includes(id) && !(id in omittedHooksRules));
    expect(unaccounted).toEqual([]);
    expect(enforced.filter((id) => id in omittedHooksRules)).toEqual([]);
    expect([...enforced].sort()).toEqual(
      ['rules-of-hooks', 'exhaustive-deps', ...enforcedHooksRules.map((id) => id.replace('react-hooks/', ''))].sort(),
    );
  });
});

describe('react lint config severity', () => {
  const ruleIds = [
    'react-hooks/rules-of-hooks',
    'react-hooks/exhaustive-deps',
    ...enforcedHooksRules,
    'no-restricted-syntax',
  ] as const;

  function ruleSeverity(level: unknown): number {
    if (level === 'error') return 2;
    if (level === 'warn') return 1;
    if (typeof level === 'number') return level;
    if (Array.isArray(level)) {
      const head: unknown = level[0];
      if (head === 'error') return 2;
      if (head === 'warn') return 1;
      if (typeof head === 'number') return head;
    }
    return 0;
  }

  it('enforces hooks and innerHTML rules as error in frontend/, shared/, and ui/', async () => {
    const samples: Array<{ tree: keyof typeof treeRoots; file: string }> = [
      { tree: 'frontend', file: path.join(frontendDir, 'src/App.tsx') },
      { tree: 'shared', file: path.join(treeRoots.shared, 'indexed.ts') },
      { tree: 'ui', file: path.join(treeRoots.ui, 'src/primitives/Loader.tsx') },
    ];
    for (const { tree, file } of samples) {
      const eslint = new ESLint({ cwd: treeRoots[tree] });
      const config = await eslint.calculateConfigForFile(file);
      expect(config?.rules, file).toBeDefined();
      for (const ruleId of ruleIds) {
        expect(ruleSeverity(config?.rules?.[ruleId]), `${ruleId} @ ${tree}/${file}`).toBe(2);
      }
    }
  });
});

describe('lint script', () => {
  it('uses --max-warnings 0', () => {
    const pkg = JSON.parse(readFileSync(path.join(frontendDir, 'package.json'), 'utf8')) as {
      scripts: { lint: string; 'lint:prune': string };
    };
    expect(pkg.scripts.lint).toContain('--max-warnings 0');
    expect(pkg.scripts['lint:prune']).toContain('--max-warnings 0');
  });
});