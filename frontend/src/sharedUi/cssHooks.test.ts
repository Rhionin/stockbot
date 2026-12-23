import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// A component names a styling hook with webHook="x", which renders data-ui="x".
// A stylesheet that targets `.x` instead styles nothing, and nothing else
// notices: the categories list shipped unstyled that way. This test finds
// that mismatch, and CSS that targets a data-ui value no source mentions.
//
// To fix a failure, make the stylesheet select [data-ui~='x'] (keep `.x` only
// as a second selector if a class is also set). The baseline next to this test
// only shrinks: delete an entry once you fix or remove it, never add one. The
// test also fails when an entry is stale, so a fixed hook cannot linger there.

const root = path.resolve(import.meta.dirname, '../../..')
const sourceRoots = ['frontend/src', 'ui/src', 'shared']
const baselinePath = path.join(import.meta.dirname, 'cssHooks.baseline.json')

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'generated') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, exts, out)
    else if (exts.some((ext) => name.endsWith(ext)) && !/\.test\.[tj]sx?$/.test(name)) out.push(full)
  }
  return out
}

function filesUnder(exts: string[]): string[] {
  return sourceRoots.flatMap((dir) => walk(path.join(root, dir), exts))
}

/** Literal webHook="x" values. */
export function webHooksUsed(sources: string[]): Set<string> {
  const hooks = new Set<string>()
  for (const source of sources) {
    for (const match of source.matchAll(/\bwebHook=(?:"([^"{}]+)"|\{\s*['"]([^'"]+)['"]\s*\})/g)) {
      const value = match[1] ?? match[2]
      if (value) for (const token of value.split(/\s+/)) hooks.add(token)
    }
  }
  return hooks
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Values selected as [data-ui~=x], [data-ui='x'] or [data-ui="x"]. */
export function dataUiSelected(styles: string[]): Set<string> {
  const values = new Set<string>()
  for (const css of styles) {
    for (const match of stripCssComments(css).matchAll(/\[data-ui[~|^$*]?=\s*(?:'([^']+)'|"([^"]+)"|([\w-]+))\s*\]/g)) {
      const value = match[1] ?? match[2] ?? match[3]
      if (value) values.add(value)
    }
  }
  return values
}

/** Class names selected as .x. Declarations and numbers such as 0.5rem are skipped. */
export function classesSelected(styles: string[]): Set<string> {
  const classes = new Set<string>()
  for (const css of styles) {
    const selectors = stripCssComments(css).replace(/\{[^{}]*\}/g, '{}')
    for (const match of selectors.matchAll(/(?<![\w\d)\]-])\.(-?[A-Za-z_][\w-]*)/g)) {
      if (match[1]) classes.add(match[1])
    }
  }
  return classes
}

/** Hooks a component sets and a stylesheet targets only by class, so the style never applies. */
export function classOnlyHooks(sources: string[], styles: string[]): string[] {
  const dataUi = dataUiSelected(styles)
  const classes = classesSelected(styles)
  return [...webHooksUsed(sources)].filter((hook) => classes.has(hook) && !dataUi.has(hook)).sort()
}

/** data-ui values a stylesheet targets that no source file mentions. */
export function deadDataUiSelectors(sources: string[], styles: string[]): string[] {
  const text = sources.join('\n')
  return [...dataUiSelected(styles)]
    .filter((value) => !new RegExp(`(?<![\\w-])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text))
    .sort()
}

function readAll(files: string[]): string[] {
  return files.map((file) => readFileSync(file, 'utf8'))
}

describe('css hook fixtures', () => {
  const component = '<Box webHook="restock-row" />'

  it('flags a hook styled only by class', () => {
    expect(classOnlyHooks([component], ['.restock-row { color: red; }'])).toEqual(['restock-row'])
  })

  it('passes when the data-ui form is styled', () => {
    expect(classOnlyHooks([component], [".restock-row, [data-ui~='restock-row'] { color: red; }"])).toEqual([])
    expect(classOnlyHooks([component], ['.restock-row {} [data-ui~=restock-row] {}'])).toEqual([])
  })

  it('does not treat a decimal as a class', () => {
    expect(classOnlyHooks([component], ['a { margin: 0.5rem; } b { padding: .restock-row; }'])).toEqual([])
    expect(classOnlyHooks(['<Box webHook="5rem" />'], ['a { margin: 0.5rem }'])).toEqual([])
  })

  it('flags a data-ui selector no source mentions, and passes one a component sets', () => {
    const css = ["[data-ui~='ghost-row'] { color: red; }", "[data-ui~='restock-row'] {}"]
    expect(deadDataUiSelectors([component], css)).toEqual(['ghost-row'])
    expect(deadDataUiSelectors([component, "ui: 'ghost-row'"], css)).toEqual([])
  })
})

describe('css hooks in the repo', () => {
  const sources = readAll(filesUnder(['.tsx', '.ts']))
  const styles = readAll(filesUnder(['.css']))
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as { classOnly: string[]; dead: string[] }

  it('has no hook that a stylesheet targets only by class, outside the shrink-only baseline', () => {
    const found = classOnlyHooks(sources, styles)
    expect(found.filter((hook) => !baseline.classOnly.includes(hook))).toEqual([])
    expect(baseline.classOnly.filter((hook) => !found.includes(hook))).toEqual([])
  })

  it('has no data-ui selector no source mentions, outside the shrink-only baseline', () => {
    const found = deadDataUiSelectors(sources, styles)
    expect(found.filter((value) => !baseline.dead.includes(value))).toEqual([])
    expect(baseline.dead.filter((value) => !found.includes(value))).toEqual([])
  })
})
