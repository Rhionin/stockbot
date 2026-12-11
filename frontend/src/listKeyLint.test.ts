import { ESLint } from 'eslint';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendDir = path.resolve(import.meta.dirname, '..');

const treeRoots = {
  frontend: frontendDir,
  shared: path.join(frontendDir, '../shared'),
  ui: path.join(frontendDir, '../ui'),
} as const;

/** Paths in each tree's tsconfig scope; only used as lint targets for inline snippets. */
const realLintTargets: Record<keyof typeof treeRoots, string> = {
  frontend: path.join(frontendDir, 'src/listKeyLint.fixture.tsx'),
  shared: path.join(treeRoots.shared, 'listKeyLint.fixture.tsx'),
  ui: path.join(treeRoots.ui, 'src/primitives/listKeyLint.fixture.tsx'),
};

const missing = 'A list item needs a stable key from its data, such as an id.';
const position = 'Do not key a list item by its position: use an id from its data.';

async function lintWithRealConfig(tree: keyof typeof treeRoots, source: string) {
  // eslint.typed.js parser projects live under frontend/; file paths pick shared/ui configs.
  const eslint = new ESLint({ cwd: frontendDir });
  const [result] = await eslint.lintText(source, { filePath: realLintTargets[tree] });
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
  it('rejects a list item with no key in frontend/, shared/, and ui/', async () => {
    const sources = [
      'export const a = (rows: string[]) => <ul>{rows.map((r) => <li>{r}</li>)}</ul>',
      'export const a = (rows: string[]) => <ul>{rows.map((r) => { return <li>{r}</li> })}</ul>',
    ];
    for (const tree of Object.keys(treeRoots) as Array<keyof typeof treeRoots>) {
      for (const source of sources) {
        const messages = await lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, missing), tree).toHaveLength(1);
      }
    }
  });

  it('rejects a key made from the position in frontend/, shared/, and ui/', async () => {
    const sources = [
      'export const a = (rows: string[]) => <ul>{rows.map((r, index) => <li key={index}>{r}</li>)}</ul>',
      'export const a = (rows: string[]) => <ul>{rows.map((r, i) => <li key={`${r}-${i}`}>{r}</li>)}</ul>',
    ];
    for (const tree of Object.keys(treeRoots) as Array<keyof typeof treeRoots>) {
      for (const source of sources) {
        const messages = await lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, position), tree).toHaveLength(1);
      }
    }
  });

  it('accepts a key from the item’s data in frontend/, shared/, and ui/', async () => {
    const sources = [
      'export const a = (rows: string[]) => <ul>{rows.map((r) => <li key={r}>{r}</li>)}</ul>',
      'export const a = (rows: string[]) => <ul>{rows.map((r) => { return <li key={r}>{r}</li> })}</ul>',
    ];
    for (const tree of Object.keys(treeRoots) as Array<keyof typeof treeRoots>) {
      for (const source of sources) {
        const messages = await lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, missing), tree).toHaveLength(0);
        expect(restrictedErrors(messages, position), tree).toHaveLength(0);
      }
    }
  });
});