import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

// Runs the real rule from eslint.typed.js, so dropping or weakening it fails here.
async function listKeyRule(): Promise<Linter.RuleEntry> {
  const path = '../eslint.typed.js';
  const loaded = (await import(/* @vite-ignore */ path)) as { listKeyRule: Linter.RuleEntry };
  return loaded.listKeyRule;
}

async function lint(source: string): Promise<string[]> {
  const linter = new Linter();
  const messages = linter.verify(source, [{
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-restricted-syntax': await listKeyRule() },
  }], 'list.tsx');
  return messages.map((message) => message.message);
}

const missing = 'A list item needs a stable key from its data, such as an id.';
const position = 'Do not key a list item by its position: use an id from its data.';

describe('list key lint rule', () => {
  it('rejects a list item with no key', async () => {
    expect(await lint('export const a = (rows: string[]) => <ul>{rows.map((r) => <li>{r}</li>)}</ul>')).toEqual([missing]);
    expect(await lint('export const a = (rows: string[]) => <ul>{rows.map((r) => { return <li>{r}</li> })}</ul>')).toEqual([missing]);
  });

  it('rejects a key made from the position', async () => {
    expect(await lint('export const a = (rows: string[]) => <ul>{rows.map((r, index) => <li key={index}>{r}</li>)}</ul>')).toEqual([position]);
    expect(await lint('export const a = (rows: string[]) => <ul>{rows.map((r, i) => <li key={`${r}-${i}`}>{r}</li>)}</ul>')).toEqual([position]);
  });

  it('accepts a key from the item’s data', async () => {
    expect(await lint('export const a = (rows: string[]) => <ul>{rows.map((r) => <li key={r}>{r}</li>)}</ul>')).toEqual([]);
    expect(await lint('export const a = (rows: string[]) => <ul>{rows.map((r) => { return <li key={r}>{r}</li> })}</ul>')).toEqual([]);
  });
});
