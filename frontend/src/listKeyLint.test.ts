import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendDir = path.resolve(import.meta.dirname, '..');
const eslintCli = path.join(frontendDir, 'node_modules/eslint/bin/eslint.js');

const treeRoots = {
  frontend: frontendDir,
  shared: path.join(frontendDir, '../shared'),
  ui: path.join(frontendDir, '../ui'),
} as const;

/** On-disk lint targets in each tree; subprocess eslint loads that tree's config. */
const runtimeFixtures: Record<keyof typeof treeRoots, string> = {
  frontend: path.join(frontendDir, 'src/listKeyLint.runtime.fixture.tsx'),
  shared: path.join(treeRoots.shared, 'listKeyLint.runtime.fixture.tsx'),
  ui: path.join(treeRoots.ui, 'src/primitives/listKeyLint.runtime.fixture.tsx'),
};

const emptyFixture =
  '/** Overwritten by listKeyLint.test.ts; restored to export {} after each lint. */\nexport {};\n';

const missing = 'A list item needs a stable key from its data, such as an id.';
const position = 'Do not key a list item by its position: use an id from its data.';

type LintMessage = {
  ruleId: string | null;
  severity: number;
  message: string;
  fatal?: boolean;
};

function lintWithRealConfig(tree: keyof typeof treeRoots, source: string): LintMessage[] {
  const filePath = runtimeFixtures[tree];
  const prior = readFileSync(filePath, 'utf8');
  writeFileSync(filePath, source);
  try {
    const run = spawnSync(
      process.execPath,
      [eslintCli, '--format', 'json', '--no-cache', filePath],
      { cwd: treeRoots[tree], encoding: 'utf8', maxBuffer: 10_000_000 },
    );
    expect(run.error, `${tree} eslint spawn`).toBeUndefined();
    expect(run.stderr, `${tree} eslint stderr`).toBe('');
    const results = JSON.parse(run.stdout) as Array<{ messages: LintMessage[] }>;
    const messages = results[0]?.messages ?? [];
    const fatal = messages.find((message) => message.fatal);
    expect(fatal, `${tree} ${filePath}`).toBeUndefined();
    return messages;
  } finally {
    writeFileSync(filePath, prior === source ? emptyFixture : prior);
  }
}

function restrictedErrors(messages: LintMessage[], message: string) {
  return messages.filter(
    (entry) => entry.ruleId === 'no-restricted-syntax' && entry.severity === 2 && entry.message === message,
  );
}

describe('list key lint via configured eslint', () => {
  it(
    'enforces list-key selectors through the live no-restricted-syntax config in every tree',
    () => {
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
        const messages = lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, missing), tree).toHaveLength(1);
      }
      for (const source of positionSources) {
        const messages = lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, position), tree).toHaveLength(1);
      }
      for (const source of goodSources) {
        const messages = lintWithRealConfig(tree, source);
        expect(restrictedErrors(messages, missing), tree).toHaveLength(0);
        expect(restrictedErrors(messages, position), tree).toHaveLength(0);
      }
    }
    },
    120_000,
  );
});