import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendDir = path.resolve(import.meta.dirname, '..');
const eslintCli = path.join(frontendDir, 'node_modules/eslint/bin/eslint.js');

const treeRoots = {
  frontend: frontendDir,
  shared: path.join(frontendDir, '../shared'),
  ui: path.join(frontendDir, '../ui'),
} as const;

/** Directory in each tree where scratch fixtures are written; eslint there loads that tree's config. */
const fixtureDirs: Record<keyof typeof treeRoots, string> = {
  frontend: path.join(frontendDir, 'src'),
  shared: treeRoots.shared,
  ui: path.join(treeRoots.ui, 'src/primitives'),
};

const missing = 'A list item needs a stable key from its data, such as an id.';
const position = 'Do not key a list item by its position: use an id from its data.';

type LintMessage = {
  ruleId: string | null;
  severity: number;
  message: string;
  fatal?: boolean;
};

const placeholder = '/** Overwritten by listKeyLint.test.ts; restored to export {} after each lint. */\nexport {};\n';

/**
 * Lints every source in one eslint process; returns messages in the same order as `sources`.
 * The fixture files are tracked and rewritten in place, never deleted: other tests walk these
 * trees in parallel, and a file vanishing between their listing and read would fail them.
 */
function lintWithRealConfig(tree: keyof typeof treeRoots, sources: string[]): LintMessage[][] {
  const filePaths = sources.map((_, index) =>
    path.join(fixtureDirs[tree], `listKeyLint.runtime${index}.fixture.tsx`),
  );
  try {
    filePaths.forEach((filePath, index) => writeFileSync(filePath, sources[index] ?? ''));
    const run = spawnSync(
      process.execPath,
      [eslintCli, '--format', 'json', '--no-cache', ...filePaths],
      { cwd: treeRoots[tree], encoding: 'utf8', maxBuffer: 10_000_000 },
    );
    expect(run.error, `${tree} eslint spawn`).toBeUndefined();
    expect(run.stderr, `${tree} eslint stderr`).toBe('');
    const results = JSON.parse(run.stdout) as Array<{ filePath: string; messages: LintMessage[] }>;
    return filePaths.map((filePath) => {
      const messages = results.find((result) => result.filePath === filePath)?.messages ?? [];
      const fatal = messages.find((message) => message.fatal);
      expect(fatal, `${tree} ${filePath}`).toBeUndefined();
      return messages;
    });
  } finally {
    for (const filePath of filePaths) writeFileSync(filePath, placeholder);
  }
}

function restrictedErrors(messages: LintMessage[], message: string) {
  return messages.filter(
    (entry) => entry.ruleId === 'no-restricted-syntax' && entry.severity === 2 && entry.message === message,
  );
}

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

describe('list key lint via configured eslint', () => {
  it.each(Object.keys(treeRoots) as Array<keyof typeof treeRoots>)(
    'enforces list-key selectors through the live no-restricted-syntax config in %s',
    (tree) => {
      const all = lintWithRealConfig(tree, [...missingSources, ...positionSources, ...goodSources]);
      const missingResults = all.slice(0, 2);
      const positionResults = all.slice(2, 4);
      const goodResults = all.slice(4);
      for (const messages of missingResults) {
        expect(restrictedErrors(messages, missing), tree).toHaveLength(1);
      }
      for (const messages of positionResults) {
        expect(restrictedErrors(messages, position), tree).toHaveLength(1);
      }
      for (const messages of goodResults) {
        expect(restrictedErrors(messages, missing), tree).toHaveLength(0);
        expect(restrictedErrors(messages, position), tree).toHaveLength(0);
      }
    },
    120_000,
  );
});
