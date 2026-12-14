import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import type { RestockItem } from '../../restock/types';
import { addItemCategory, getItemHistory, setItemTarget } from '../../api/client';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { loadItemDetail, type ItemDetailData } from './loadItemDetail';

vi.mock('./loadItemDetail', () => ({ loadItemDetail: vi.fn() }));
vi.mock('../../api/client', async (original) => ({
  ...await original<typeof import('../../api/client')>(),
  listSuggestions: vi.fn().mockResolvedValue([]),
  getItemHistory: vi.fn(),
  setItemTarget: vi.fn(),
  addItemCategory: vi.fn(),
}));

let months = 3;
let inCategory = false;
const categoryMonths = 6;

function effectiveMonths(): number {
  return inCategory ? categoryMonths : months;
}

function history(): HistoryView {
  return {
    kind: 'product', id: 'beans', productId: 'product-beans', shelved: false, name: 'Beans', detail: '', onHand: 2,
    pace: { known: true, daysBetweenUses: 20.7, daysLeft: 9, daysLeftKnown: true, usesSoFar: 3, usesNeeded: 3, sparkline: [] },
    reason: { kind: 'rate', buy: 3, target: effectiveMonths() * 2, need: effectiveMonths() * 2, onHand: 2, months: effectiveMonths() },
    moves: [],
  };
}

function restock(): RestockItem {
  return {
    itemId: 'beans', productId: 'product-beans', name: 'Beans', unit: 'unit', target: { kind: 'months', value: effectiveMonths() },
    level: inCategory ? 'category' : 'item', levelName: inCategory ? 'Pantry' : undefined, sourceLabel: inCategory ? 'Pantry' : 'this item',
    valueLabel: `${effectiveMonths()} months`, rowSource: '', chain: [],
    categories: inCategory ? [{ id: 'pantry', name: 'Pantry' }] : [], setLabel: '',
  };
}

function detail(): ItemDetailData {
  return {
    history: history(),
    product: { id: 'product-beans', name: 'Beans', category: '', unitOfMeasure: 'unit', createdAt: '', barcodes: [] },
    instances: [], group: null, groups: [], restock: restock(),
    categories: [{ id: 'pantry', name: 'Pantry', items: 1, ownTargets: 0, valueLabel: '6 months', sourceLabel: 'Pantry' }],
  };
}

async function openItem() {
  render(<MemoryRouter initialEntries={['/shopping']}><PaneHost showPane><ProductLink itemId="beans">Beans</ProductLink></PaneHost></MemoryRouter>);
  fireEvent.click(screen.getByRole('link', { name: 'Beans' }));
  return screen.findByRole('button', { name: 'Change supply length: 3 months, from this item' });
}

describe('shared item pane restock standing', () => {
  beforeEach(() => {
    months = 3;
    inCategory = false;
    vi.mocked(loadItemDetail).mockImplementation(() => Promise.resolve(detail()));
    vi.mocked(getItemHistory).mockImplementation(() => Promise.resolve(history()));
    vi.mocked(setItemTarget).mockImplementation((_id, target) => { months = target.value; return Promise.resolve(restock()); });
    vi.mocked(addItemCategory).mockImplementation(() => { inCategory = true; return Promise.resolve(restock()); });
  });

  it('recalculates the restock numbers after the target is saved, without reopening the item', async () => {
    fireEvent.click(await openItem());
    const readsBefore = vi.mocked(getItemHistory).mock.calls.length;

    fireEvent.change(await screen.findByLabelText('Months'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 5 months, from this item' })).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(vi.mocked(getItemHistory).mock.calls.length).toBeGreaterThan(readsBefore);
  });

  it('recalculates the restock numbers after the item joins a category, without reopening the item', async () => {
    await openItem();
    const readsBefore = vi.mocked(getItemHistory).mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Edit categories and group' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Category' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 6 months, from Pantry' })).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(vi.mocked(getItemHistory).mock.calls.length).toBeGreaterThan(readsBefore);
  });
});
