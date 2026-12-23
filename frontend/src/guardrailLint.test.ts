import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

type PolicyBlock = { files?: string[]; ignores?: string[]; rules?: Record<string, unknown> };
type Policy = { typedLint: PolicyBlock[] };

async function policy(): Promise<Policy> {
  const path = '../eslint.typed.js';
  return import(/* @vite-ignore */ path) as Promise<Policy>;
}

function lint(source: string, rules: Record<string, unknown>) {
  return new Linter().verify(
    source,
    [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser }, rules: rules as Linter.RulesRecord }],
    'spec.ts',
  );
}

async function e2eRules() {
  const block = (await policy()).typedLint.find((b) => b.files?.includes('**/e2e/**/*.{ts,tsx}') && b.rules?.['no-restricted-syntax']);
  if (!block?.rules) throw new Error('the e2e spec block is missing from typedLint');
  return { 'no-restricted-syntax': block.rules['no-restricted-syntax'] };
}

describe('e2e spec lint bans', () => {
  it('rejects a CSS class locator', async () => {
    const messages = lint("await page.locator('.login-brand').click()", await e2eRules());
    expect(messages.map((m) => m.message)).toEqual([expect.stringContaining('CSS class or id')]);
  });

  it('rejects an id locator', async () => {
    const messages = lint("await page.locator('#main').click()", await e2eRules());
    expect(messages).toHaveLength(1);
  });

  it('allows data-ui, role and relative locators', async () => {
    const source = `
      await page.locator("[data-ui~='bin-page']").click()
      await option.locator('..').boundingBox()
      await page.getByRole('button', { name: 'Save' }).click()
    `;
    expect(lint(source, await e2eRules())).toEqual([]);
  });

  it('rejects page.waitForTimeout', async () => {
    const messages = lint('await page.waitForTimeout(300)', await e2eRules());
    expect(messages.map((m) => m.message)).toEqual([expect.stringContaining('wait for a visible state')]);
  });
});

describe('function size and complexity caps', () => {
  async function sizeRules() {
    const block = (await policy()).typedLint.find((b) => b.rules && 'max-lines-per-function' in b.rules);
    if (!block?.rules) throw new Error('the size and complexity block is missing from typedLint');
    expect(block.ignores).toContain('**/e2e/**');
    return { 'max-lines-per-function': block.rules['max-lines-per-function'], complexity: block.rules['complexity'] };
  }

  it('rejects a function over 150 code lines', async () => {
    const body = Array.from({ length: 151 }, (_, i) => `  const v${String(i)} = ${String(i)}`).join('\n');
    const messages = lint(`export function big() {\n${body}\n}`, await sizeRules());
    expect(messages.map((m) => m.ruleId)).toEqual(['max-lines-per-function']);
  });

  it('does not count blank lines or comments', async () => {
    const body = Array.from({ length: 140 }, (_, i) => `  const v${String(i)} = ${String(i)}\n\n  // note`).join('\n');
    expect(lint(`export function ok() {\n${body}\n}`, await sizeRules())).toEqual([]);
  });

  it('rejects a function with more than 20 branches', async () => {
    const branches = Array.from({ length: 20 }, (_, i) => `  if (x === ${String(i)}) return ${String(i)}`).join('\n');
    const messages = lint(`export function branchy(x: number) {\n${branches}\n  return -1\n}`, await sizeRules());
    expect(messages.map((m) => m.ruleId)).toEqual(['complexity']);
  });
});
