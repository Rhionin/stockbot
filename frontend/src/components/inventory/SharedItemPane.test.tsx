import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import type { RestockItem } from '../../restock/types';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { installFakeBackend, type FakeBackend } from '../../test/fakeBackend';
import { historyPace, paceReason } from '../../testFixtures/wire';

let months = 3;
let usingCategory = false;

const effective = () => (usingCategory ? 6 : months);

function history(id: string): HistoryView {
  return {
    kind: 'product', id, productId: `product-${id}`, shelved: false, name: `Item ${id}`, detail: '', onHand: 2,
    pace: historyPace({ known: true, daysBetweenUses: 20.7, daysLeft: 9, daysLeftKnown: true, usesSoFar: 3, usesNeeded: 3 }),
    reason: paceReason({ kind: 'rate', buy: 3, target: effective() * 2, need: effective() * 2, onHand: 2, months: effective() }),
    moves: [],
  };
}

function restock(id: string): RestockItem {
  return {
    itemId: id, productId: `product-${id}`, name: `Item ${id}`, unit: 'unit', target: { kind: 'months', value: effective() },
    level: usingCategory ? 'category' : 'item', levelName: usingCategory ? 'Pantry' : undefined,
    sourceLabel: usingCategory ? 'Pantry' : 'this item', valueLabel: `${effective()} months`, rowSource: '', chain: [],
    categories: usingCategory ? [{ id: 'pantry', name: 'Pantry' }] : [], setLabel: '',
    ...(usingCategory ? { useAction: 'Use category target' } : {}),
  };
}

function seed(): FakeBackend {
  const backend = installFakeBackend();
  for (const id of ['a', 'b']) {
    backend
      .on('GET', `/api/items/${id}/history`, () => history(id))
      .on('GET', `/api/products/product-${id}`, { id: `product-${id}`, name: `Item ${id}`, category: '', unitOfMeasure: 'unit', createdAt: '', barcodes: [] })
      .on('GET', `/api/inventory/${id}/instances`, [])
      .on('PUT', `/api/restock/items/${id}`, (req) => { months = (req.body as { value: number }).value; return restock(id); })
      .on('DELETE', `/api/restock/items/${id}`, () => { usingCategory = false; return restock(id); });
  }
  return backend
    .on('GET', '/api/groups', [])
    .on('GET', '/api/group-suggestions', [])
    .on('GET', '/api/restock', () => ({ household: { kind: 'months', value: 3 }, items: [restock('a'), restock('b')], categories: [] }));
}

const mount = () => render(
  <MemoryRouter initialEntries={['/shopping']}>
    <PaneHost showPane><ProductLink itemId="a">A</ProductLink><ProductLink itemId="b">B</ProductLink></PaneHost>
  </MemoryRouter>,
);

describe('shared item pane', () => {
  beforeEach(() => {
    months = 3;
    usingCategory = false;
  });

  it('discards a late response when another item is selected', async () => {
    const backend = seed();
    let releaseA: () => void = () => {};
    const heldA = new Promise<void>((resolve) => { releaseA = resolve; });
    backend.on('GET', '/api/items/a/history', () => heldA.then(() => history('a')));
    mount();
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    fireEvent.click(screen.getByRole('link', { name: 'B' }));
    expect(await screen.findByText('Item b')).toBeInTheDocument();
    releaseA();
    await heldA;
    await screen.findByText('Item b');
    expect(screen.queryByText('Item a')).not.toBeInTheDocument();
  });

  it('shows recalculated restock numbers after a target is saved', async () => {
    seed();
    mount();
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change supply length: 3 months, from this item' }));
    expect(screen.getByText('6')).toBeInTheDocument();

    fireEvent.change(await screen.findByLabelText('Months'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 5 months, from this item' })).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
  });

  it('shows the broader target after clearing the item target', async () => {
    usingCategory = true;
    seed();
    mount();
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change supply length: 6 months, from Pantry' }));
    expect(screen.getByText('12')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Use category target' }));
    expect(await screen.findByRole('button', { name: 'Change supply length: 3 months, from this item' })).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
  });
});
