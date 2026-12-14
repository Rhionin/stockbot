import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HistoryView } from '@stockbot/shared/types';
import type { RestockItem } from '../../restock/types';
import { clearItemTarget, getItemHistory, setItemTarget } from '../../api/client';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { loadItemDetail, type ItemDetailData } from './loadItemDetail';

vi.mock('./loadItemDetail', () => ({ loadItemDetail: vi.fn() }));
vi.mock('../../api/client', async (original) => ({
  ...await original<typeof import('../../api/client')>(),
  listSuggestions: vi.fn().mockResolvedValue([]),
  getItemHistory: vi.fn(),
  setItemTarget: vi.fn(),
  clearItemTarget: vi.fn(),
}));

let months = 3;

function history(): HistoryView {
  return {
    kind: 'product', id: 'beans', productId: 'product-beans', shelved: false, name: 'Beans', detail: '', onHand: 2,
    pace: { known: true, daysBetweenUses: 20.7, daysLeft: 9, daysLeftKnown: true, usesSoFar: 3, usesNeeded: 3, sparkline: [] },
    reason: { kind: 'rate', buy: 3, target: months * 2, need: months * 2, onHand: 2, months },
    moves: [],
  };
}

function restock(): RestockItem {
  return {
    itemId: 'beans', productId: 'product-beans', name: 'Beans', unit: 'unit', target: { kind: 'months', value: months },
    level: 'item', sourceLabel: 'this item', valueLabel: `${months} months`, rowSource: '', chain: [], useAction: 'Use the household default',
    categories: [], setLabel: '',
  };
}

function detail(): ItemDetailData {
  return {
    history: history(),
    product: { id: 'product-beans', name: 'Beans', category: '', unitOfMeasure: 'unit', createdAt: '', barcodes: [] },
    instances: [], group: null, groups: [], restock: restock(), categories: [],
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
    vi.mocked(loadItemDetail).mockImplementation(() => Promise.resolve(detail()));
    vi.mocked(getItemHistory).mockImplementation(() => Promise.resolve(history()));
    vi.mocked(setItemTarget).mockImplementation((_id, target) => { months = target.value; return Promise.resolve(restock()); });
    vi.mocked(clearItemTarget).mockImplementation(() => { months = 3; return Promise.resolve(restock()); });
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

  it('recalculates the restock numbers after the item goes back to the broader target', async () => {
    months = 5;
    render(<MemoryRouter initialEntries={['/shopping']}><PaneHost showPane><ProductLink itemId="beans">Beans</ProductLink></PaneHost></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: 'Beans' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change supply length: 5 months, from this item' }));
    expect(screen.getByText('10')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Use the household default' }));

    expect(await screen.findByRole('button', { name: 'Change supply length: 3 months, from this item' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('10')).not.toBeInTheDocument());
  });
});
