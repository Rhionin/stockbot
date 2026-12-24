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

describe('fixed timer wait bans', () => {
  async function testFileRules() {
    const block = (await policy()).typedLint.find((b) => b.files?.includes('**/*.test.{ts,tsx}') && b.rules?.['no-restricted-syntax']);
    if (!block?.rules) throw new Error('the test file block is missing from typedLint');
    return { 'no-restricted-syntax': block.rules['no-restricted-syntax'] };
  }
  const waitSource = 'await new Promise((resolve) => setTimeout(resolve, 20))';

  it('rejects a setTimeout wait in an e2e spec', async () => {
    const messages = lint(waitSource, await e2eRules());
    expect(messages.map((m) => m.message)).toEqual([expect.stringContaining('holdRoute')]);
  });

  it('rejects a setTimeout wait in a Vitest file, including window.setTimeout', async () => {
    expect(lint(waitSource, await testFileRules())).toHaveLength(1);
    expect(lint('window.setTimeout(done, 5)', await testFileRules())).toHaveLength(1);
  });

  it('allows test.setTimeout and fake timer advances', async () => {
    const source = `
      test.setTimeout(60_000)
      await vi.advanceTimersByTimeAsync(20)
      vi.advanceTimersByTime(20)
    `;
    expect(lint(source, await e2eRules())).toEqual([]);
    expect(lint(source, await testFileRules())).toEqual([]);
  });

  it('allows a disabled line that gives a reason', async () => {
    const source = `// eslint-disable-next-line no-restricted-syntax -- the code under test reads the real clock
${waitSource}`;
    expect(lint(source, await testFileRules())).toEqual([]);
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
