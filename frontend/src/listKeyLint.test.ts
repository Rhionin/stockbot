import { ESLint } from 'eslint';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendDir = path.resolve(import.meta.dirname, '..');

const treeRoots = {
  frontend: frontendDir,
  shared: path.join(frontendDir, '../shared'),
  ui: path.join(frontendDir, '../ui'),
} as const;

/** On-disk lint targets in each tree; picks up that tree's nearest eslint config. */
const runtimeFixtures: Record<keyof typeof treeRoots, string> = {
  frontend: path.join(frontendDir, 'src/listKeyLint.runtime.fixture.tsx'),
  shared: path.join(treeRoots.shared, 'listKeyLint.runtime.fixture.tsx'),
  ui: path.join(treeRoots.ui, 'src/primitives/listKeyLint.runtime.fixture.tsx'),
};

const emptyFixture = '/** Overwritten by listKeyLint.test.ts; restored to export {} after each lint. */\nexport {};\n';

const missing = 'A list item needs a stable key from its data, such as an id.';
const position = 'Do not key a list item by its position: use an id from its data.';

async function lintWithRealConfig(tree: keyof typeof treeRoots, source: string) {
  const filePath = runtimeFixtures[tree];
  const prior = readFileSync(filePath, 'utf8');
  writeFileSync(filePath, source);
  try {
    const eslint = new ESLint({ cwd: frontendDir });
    const [result] = await eslint.lintFiles([filePath]);
    const fatal = result?.messages.find((message) => message.fatal);
    expect(fatal, `${tree} ${filePath}`).toBeUndefined();
    return result?.messages ?? [];
  } finally {
    writeFileSync(filePath, prior === source ? emptyFixture : prior);
  }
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