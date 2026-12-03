import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = join(__dirname, '../../..');

// Shared UI reads its colors from the web theme. Native gets them from a file generated
// from that theme (locked by nativeTheme.test.ts); themeVars.ts holds Mantine's own
// scheme-dependent literals, which the web installs as CSS variables.
const ALLOWED = new Set(['ui/src/theme/nativeTheme.generated.ts', 'ui/src/theme/themeVars.ts']);

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walk(full, acc);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const hasColorLiteral = (source: string) => /#[0-9a-fA-F]{3,8}\b/.test(source) || /rgba?\(\s*\d/.test(source);

describe('color literal ratchet', () => {
  it('flags hex and rgba() literals', () => {
    expect(hasColorLiteral('const a = "rgba(18, 52, 86, 0.42)";')).toBe(true);
    expect(hasColorLiteral('const a = "#123456";')).toBe(true);
    expect(hasColorLiteral('const a = theme.color("--mantine-color-text");')).toBe(false);
  });

  it('keeps raw color literals out of ui/ except the theme files', () => {
    const violations = walk(join(repoRoot, 'ui/src'))
      .map((file) => relative(repoRoot, file))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => hasColorLiteral(stripComments(readFileSync(join(repoRoot, rel), 'utf8'))));
    expect(violations).toEqual([]);
  });
});
