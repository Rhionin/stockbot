import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const surfaces: { file: string; references: string[] }[] = [
  { file: 'inventory/ItemRow.tsx', references: ['item.product.name'] },
  { file: 'inventory/GroupRow.tsx', references: ['member.name'] },
  { file: 'queue/ScanEntryCard.tsx', references: ['productName'] },
  { file: 'history/LedgerPage.tsx', references: ['move.productName'] },
  { file: 'history/HistoryPage.tsx', references: ['move.productName'] },
  // Shopping rows keep the plain round 4 look, but the name opens the item like the other tabs.
  { file: 'shopping/ShoppingLineRow.tsx', references: ['title'] },
  { file: 'shopping/ZeroForTripStatusBlock.tsx', references: ['title'] },
  { file: 'groups/GroupDetailPage.tsx', references: ['member.name'] },
  { file: 'restock/CategoryPage.tsx', references: ['item.name'] },
];

// X1–X5: these product mentions are choices, previews or results, not entry points.
const exemptions = [
  { file: 'groups/InboxPage.tsx', markers: ['suggestion-name'] },
  { file: 'queue/ScanEntryCard.tsx', markers: ['Looks like {hint.name}'] },
  { file: 'queue/FindItemSheet.tsx', markers: ['find-item-hit'] },
  { file: 'shopping/TripBuyPicker.tsx', markers: ['trip-buy-picker__name'] },
  { file: 'restock/StopDialog.tsx', markers: ['preview.stop.map', 'preview.keep.map'] },
  { file: 'shopping/ProvisionResultPanel.tsx', markers: ['provision-result-item'] },
];

function scan(source: string, references: string[]): string[] {
  const file = ts.createSourceFile('surface.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const errors: string[] = [];
  const interactive = new Set(['a', 'Link', 'button']);
  const isTag = (node: ts.Node, names: Set<string>) => (ts.isJsxElement(node) && names.has(node.openingElement.tagName.getText(file)))
    || (ts.isJsxSelfClosingElement(node) && names.has(node.tagName.getText(file)));
  const hasAncestor = (node: ts.Node, names: Set<string>) => {
    let parent = node;
    while (!ts.isSourceFile(parent)) {
      parent = parent.parent;
      if (isTag(parent, names)) return true;
    }
    return false;
  };
  const links = new Set(['ProductLink']);
  const actions = new Set(['Button', 'MenuItem', 'ActionIcon']);
  const hasExemption = (node: ts.Node) => {
    let current = node;
    while (!ts.isSourceFile(current)) {
      const parent = current.parent;
      if (ts.isJsxElement(parent)) {
        const index = parent.children.findIndex((child) => child === current);
        const preceding = index < 0 ? undefined : parent.children.slice(0, index).reverse().find((child) => !ts.isJsxText(child) || child.getText(file).trim() !== '');
        if (preceding && /product-link-exempt:\s*[^\s*}][^*}]*/.test(preceding.getText(file))) return true;
      }
      current = parent;
    }
    return false;
  };
  function visit(node: ts.Node) {
    const expression = ts.isJsxExpression(node) && node.expression ? node.expression.getText(file) : '';
    const productReference = references.includes(expression) || /(?:\.product\??\.name|\.productName)$/.test(expression) || expression === 'productName';
    if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)
      && productReference && !hasAncestor(node, links) && !hasAncestor(node, actions) && !hasExemption(node)) {
      errors.push(`unlinked ${node.expression.getText(file)}`);
    }
    if (isTag(node, links)) {
      if (hasAncestor(node, interactive)) errors.push('nested product link');
      const checkChildren = (child: ts.Node) => {
        if (child !== node && isTag(child, interactive)) errors.push('interactive child');
        ts.forEachChild(child, checkChildren);
      };
      ts.forEachChild(node, checkChildren);
    }
    if (ts.isJsxSelfClosingElement(node) && ['ProductPhoto', 'Avatar'].includes(node.tagName.getText(file))) {
      const name = node.attributes.properties.find((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(file) === 'name');
      if (name && references.some((reference) => name.getText(file).includes(reference)) && !hasAncestor(node, links)) errors.push('unlinked product photo');
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (/product-link-exempt:\s*(?:\*\/|\})/.test(source)) errors.push('empty exemption');
  return errors;
}

describe('product link guard', () => {
  it('rejects raw product references and nested interactive controls', () => {
    expect(scan('<p>{productName}</p>', ['productName'])).toContain('unlinked productName');
    expect(scan('<ProductLink>{productName}</ProductLink>', ['productName'])).toEqual([]);
    expect(scan('<a><ProductLink>{productName}</ProductLink></a>', ['productName'])).toContain('nested product link');
    expect(scan('<ProductLink><button>Open</button></ProductLink>', [])).toContain('interactive child');
    expect(scan('<div>{/* product-link-exempt: chooser */}<p>{productName}</p></div>', ['productName'])).toEqual([]);
    expect(scan('{/* product-link-exempt: */}', [])).toContain('empty exemption');
  });

  it('covers product references in the entry surfaces', () => {
    for (const surface of surfaces) {
      const source = readFileSync(resolve(import.meta.dirname, '..', surface.file), 'utf8');
      for (const reference of surface.references) expect(source, `${surface.file}: missing ${reference}`).toContain(reference);
      expect(scan(source, surface.references), surface.file).toEqual([]);
    }
  });

  it('keeps every approved non-entry exemption checked', () => {
    for (const exemption of exemptions) {
      const source = readFileSync(resolve(import.meta.dirname, '..', exemption.file), 'utf8');
      for (const marker of exemption.markers) expect(source, `${exemption.file}: stale exemption`).toContain(marker);
    }
  });
});
