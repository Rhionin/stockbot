import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HistoryView, ProductGroup } from '@stockbot/shared/types';
import type { RestockItem } from '../../restock/types';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { syntheticGroup } from '../groups/syntheticGroup';
import { installFakeBackend } from '../../test/fakeBackend';
import { historyPace, paceReason } from '../../testFixtures/wire';

let months = 3;
let inCategory = false;
let inGroup = false;
const categoryMonths = 6;
const groupMonths = 8;

function effectiveMonths(): number {
  if (inGroup) return groupMonths;
  return inCategory ? categoryMonths : months;
}

function snacks(): ProductGroup {
  return syntheticGroup({
    id: 'snacks', name: 'Snacks', defaultMonths: groupMonths,
    members: inGroup ? [{ productId: 'product-beans', itemId: 'beans', name: 'Beans', onHand: 2, sizeKind: null, size: null }] : [],
  });
}

function history(): HistoryView {
  return {
    kind: 'product', id: 'beans', productId: 'product-beans', shelved: false, name: 'Beans', detail: '', onHand: 2,
    pace: historyPace({ known: true, daysBetweenUses: 20.7, daysLeft: 9, daysLeftKnown: true, usesSoFar: 3, usesNeeded: 3 }),
    reason: paceReason({ kind: 'rate', buy: 3, target: effectiveMonths() * 2, need: effectiveMonths() * 2, onHand: 2, months: effectiveMonths() }),
    moves: [],
  };
}

function restock(): RestockItem {
  return {
    itemId: 'beans', productId: 'product-beans', name: 'Beans', unit: 'unit', target: { kind: 'months', value: effectiveMonths() },
    level: inGroup ? 'group' : inCategory ? 'category' : 'item', levelName: inGroup ? 'Snacks' : inCategory ? 'Pantry' : undefined,
    sourceLabel: inGroup ? 'Snacks group' : inCategory ? 'Pantry' : 'this item',
    valueLabel: `${effectiveMonths()} months`, rowSource: '', chain: [],
    categories: inCategory ? [{ id: 'pantry', name: 'Pantry' }] : [], setLabel: '',
  };
}

const product = { id: 'product-beans', name: 'Beans', category: '', unitOfMeasure: 'unit', createdAt: '', barcodes: [] };
const categories = [{ id: 'pantry', name: 'Pantry', items: 1, ownTargets: 0, valueLabel: '6 months', sourceLabel: 'Pantry' }];

async function openItem(label = 'Change supply length: 3 months, from this item') {
  render(<MemoryRouter initialEntries={['/shopping']}><PaneHost showPane><ProductLink itemId="beans">Beans</ProductLink></PaneHost></MemoryRouter>);
  fireEvent.click(screen.getByRole('link', { name: 'Beans' }));
  return screen.findByRole('button', { name: label });
}

describe('shared item pane restock standing', () => {
  beforeEach(() => {
    months = 3;
    inCategory = false;
    inGroup = false;
    installFakeBackend()
      .on('GET', '/api/items/beans/history', () => history())
      .on('GET', '/api/products/product-beans', product)
      .on('GET', '/api/inventory/beans/instances', [])
      .on('GET', '/api/groups', () => [snacks()])
      .on('GET', '/api/group-suggestions', [])
      .on('GET', '/api/restock', () => ({ household: { kind: 'months', value: 3 }, items: [restock()], categories }))
      .on('PUT', '/api/restock/items/beans', (req) => { months = (req.body as { value: number }).value; return restock(); })
      .on('POST', '/api/restock/items/beans/categories', () => { inCategory = true; return restock(); })
      .on('DELETE', '/api/restock/items/beans/categories/pantry', () => { inCategory = false; return restock(); })
      .on('DELETE', '/api/groups/snacks/members/product-beans', () => { inGroup = false; return { deleted: false, group: snacks() }; })
      .on('POST', '/api/groups/snacks/members', () => { inGroup = true; return snacks(); });
  });

  it('recalculates the restock numbers after the target is saved, without reopening the item', async () => {
    fireEvent.click(await openItem());

    fireEvent.change(await screen.findByLabelText('Months'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 5 months, from this item' })).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
  });

  it('recalculates the restock numbers after the item joins a category, without reopening the item', async () => {
    await openItem();

    fireEvent.click(screen.getByRole('button', { name: 'Edit categories and group' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Category' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 6 months, from Pantry' })).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('recalculates the restock numbers after the item leaves a category, without reopening the item', async () => {
    inCategory = true;
    await openItem('Change supply length: 6 months, from Pantry');

    fireEvent.click(screen.getByRole('button', { name: 'Edit categories and group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Pantry' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 3 months, from this item' })).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
  });

  it('recalculates the restock numbers after the item is removed from a group, without reopening the item', async () => {
    inGroup = true;
    await openItem('Change supply length: 8 months, from Snacks group');

    fireEvent.click(screen.getByRole('button', { name: 'Edit categories and group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from group' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 3 months, from this item' })).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
  });

  it('recalculates the restock numbers after the add-to-group sheet changes the group, without reopening the item', async () => {
    await openItem();

    fireEvent.click(screen.getByRole('button', { name: 'Edit categories and group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to a group…' }));
    fireEvent.click(await screen.findByRole('button', { name: /Snacks/ }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 8 months, from Snacks group' })).toBeInTheDocument();
    expect(screen.getByText('16')).toBeInTheDocument();
  });
});
