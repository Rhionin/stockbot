import { ESLint } from 'eslint';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendDir = path.resolve(import.meta.dirname, '..');

const treeRoots = {
  frontend: frontendDir,
  shared: path.join(frontendDir, '../shared'),
  ui: path.join(frontendDir, '../ui'),
} as const;

/** Paths in each tree's tsconfig scope (relative to frontend/); lint targets for inline snippets. */
const realLintTargets: Record<keyof typeof treeRoots, string> = {
  frontend: 'src/listKeyLint.fixture.tsx',
  shared: '../shared/listKeyLint.fixture.tsx',
  ui: '../ui/src/primitives/listKeyLint.fixture.tsx',
};

const missing = 'A list item needs a stable key from its data, such as an id.';
const position = 'Do not key a list item by its position: use an id from its data.';

async function lintWithRealConfig(tree: keyof typeof treeRoots, source: string) {
  const filePath = path.resolve(frontendDir, realLintTargets[tree]);
  const eslint = new ESLint({ cwd: frontendDir });
  const [result] = await eslint.lintText(source, { filePath });
  const fatal = result?.messages.find((message) => message.fatal);
  expect(fatal, `${tree} ${realLintTargets[tree]}`).toBeUndefined();
  return result?.messages ?? [];
}

function restrictedErrors(
  messages: Awaited<ReturnType<typeof lintWithRealConfig>>,
  message: string,
) {
  return messages.filter(
    (entry) => entry.ruleId === 'no-restricted-syntax' && entry.severity === 2 && entry.message === message,
  );
}

describe('list key lint via configured eslint', () => {
  it('enforces list-key selectors through the live no-restricted-syntax config in every tree', async () => {
    const missingSources = [
      'export const a = (rows: string[]) => <ul>{rows.map((r) => <li>{r}</li>)}</ul>',
      'export const a = (rows: string[]) => <ul>{rows.map((r) => { return <li>{r}</li> })}</ul>',
    ];
    const positionSources = [
      'export const a = (rows: string[]) => <ul>{rows.map((r, index) => <li key={index}>{r}</li>)}</ul>',
      'export const a = (rows: string[]) => <ul>{rows.map((r, i) => <li key={`${r}-${i}`}>{r}</li>)}</ul>',
    ];
    const goodSources = [
      'export const a = (rows: string[]) => <ul>{rows.map((r) => <li key={r}>{r}</li>)}</ul>',
      'export const a = (rows: string[]) => <ul>{rows.map((r) => { return <li key={r}>{r}</li> })}</ul>',
    ];
    const trees = Object.keys(treeRoots) as Array<keyof typeof treeRoots>;
    for (const tree of trees) {
      for (const source of missingSources) {
        const messages = await lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, missing), tree).toHaveLength(1);
      }
      for (const source of positionSources) {
        const messages = await lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, position), tree).toHaveLength(1);
      }
      for (const source of goodSources) {
        const messages = await lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, missing), tree).toHaveLength(0);
        expect(restrictedErrors(messages, position), tree).toHaveLength(0);
      }
    }
  });
});