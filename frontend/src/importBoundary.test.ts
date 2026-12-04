import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nth } from '@stockbot/shared/indexed';

const repoRoot = join(process.cwd(), '..');

const specifierPattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*)(['"])([^'"]+)\1/g;

function specifiers(source: string): string[] {
  return [...source.matchAll(specifierPattern)].map((match) => nth(match, 2));
}

// The web-derived shared UI (ADR-004). The web app may import these and
// nothing else from ui/.
const WEB_DERIVED_UI = ['@stockbot/ui/primitives', '@stockbot/ui/theme'];

export function isWebDerivedUi(specifier: string): boolean {
  return WEB_DERIVED_UI.some((entry) => specifier === entry || specifier.startsWith(`${entry}/`));
}

// frontend may import @stockbot/shared and the web-derived ui. ui may import
// @stockbot/shared only. shared/ is a leaf: it may not import frontend or ui.
export function importBoundaryViolation(
  home: 'frontend' | 'shared' | 'ui',
  specifier: string,
): string | null {
  if (specifier === '@stockbot/shared' || specifier.startsWith('@stockbot/shared/')) return null;
  const mentionsFrontend = /(?:^|\/)frontend(?:\/|$)/.test(specifier);
  const namesUi = specifier === '@stockbot/ui' || specifier.startsWith('@stockbot/ui/');
  if (home === 'frontend' && isWebDerivedUi(specifier)) return null;
  if (home === 'frontend' && namesUi) {
    return `frontend imports ui outside primitives and theme via "${specifier}"`;
  }
  if (home === 'ui' && (specifier.startsWith('@tamagui/') || specifier === 'tamagui')) {
    return `ui imports Tamagui via "${specifier}"`;
  }
  if (home === 'shared' && (mentionsFrontend || namesUi || /\.\.\/ui(\/|$)/.test(specifier))) {
    return `shared imports an app via "${specifier}"`;
  }
  if (home === 'ui' && (mentionsFrontend || namesUi)) {
    return `ui imports outside shared via "${specifier}"`;
  }
  return null;
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'coverage') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(name)) acc.push(full);
  }
  return acc;
}

function homeOf(rel: string): 'frontend' | 'shared' | 'ui' | null {
  if (rel.startsWith('frontend/')) return 'frontend';
  if (rel.startsWith('shared/')) return 'shared';
  if (rel.startsWith('ui/')) return 'ui';
  return null;
}

const enumDeclaration = /^\s*(?:export\s+)?(?:const\s+)?enum\s+/;
const namespaceDeclaration = /^\s*(?:export\s+)?namespace\s+/;

describe('import boundaries', () => {
  it('allows shared and the web-derived ui, and rejects the rest', () => {
    expect(importBoundaryViolation('frontend', '@stockbot/shared/types')).toBeNull();
    expect(importBoundaryViolation('frontend', '../../api/client')).toBeNull();
    expect(importBoundaryViolation('shared', './contract')).toBeNull();
    expect(importBoundaryViolation('shared', '../frontend/src/theme')).toMatch(/shared imports/);
    expect(importBoundaryViolation('ui', '@stockbot/shared/brandTokens')).toBeNull();
    expect(importBoundaryViolation('ui', '../../frontend/src/theme')).toMatch(/ui imports/);
    expect(importBoundaryViolation('shared', '@stockbot/ui')).toMatch(/shared imports/);
    expect(importBoundaryViolation('shared', '../ui/src/primitives')).toMatch(/shared imports/);
    expect(importBoundaryViolation('frontend', '@stockbot/ui/primitives')).toBeNull();
    expect(importBoundaryViolation('frontend', '@stockbot/ui/theme/themeVars')).toBeNull();
    expect(importBoundaryViolation('frontend', '@stockbot/ui')).toMatch(/outside primitives and theme/);
    expect(importBoundaryViolation('frontend', '@stockbot/ui/primitivesExtra')).toMatch(/outside primitives and theme/);
    expect(importBoundaryViolation('ui', '@tamagui/core')).toMatch(/Tamagui/);
    expect(importBoundaryViolation('ui', 'react-native')).toBeNull();
  });

  it('keeps frontend, shared, and ui on their own sides of the door', () => {
    const violations: string[] = [];
    for (const tree of ['frontend', 'shared', 'ui']) {
      for (const file of walk(join(repoRoot, tree))) {
        const rel = relative(repoRoot, file);
        const home = homeOf(rel);
        if (home === null) continue;
        const source = readFileSync(file, 'utf8');
        for (const specifier of specifiers(source)) {
          const violation = importBoundaryViolation(home, specifier);
          if (violation) violations.push(`${rel}: ${violation}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps shared free of enum and namespace declarations', () => {
    const violations: string[] = [];
    for (const file of walk(join(repoRoot, 'shared'))) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
        if (enumDeclaration.test(line) || namespaceDeclaration.test(line)) {
          violations.push(`${relative(repoRoot, file)}:${index + 1}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});
