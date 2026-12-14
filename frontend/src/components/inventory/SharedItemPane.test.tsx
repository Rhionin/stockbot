import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { loadItemDetail, type ItemDetailData } from './loadItemDetail';
import { historyPace } from '../../testFixtures/wire';

vi.mock('./loadItemDetail', () => ({ loadItemDetail: vi.fn() }));
vi.mock('../../api/client', async (original) => ({ ...await original<typeof import('../../api/client')>(), listSuggestions: vi.fn().mockResolvedValue([]) }));
vi.mock('./ItemDetailSheet', () => ({ ItemDetailSheet: ({ itemId, item }: { itemId: string | null; item: { item: { product: { name: string } } } | null }) => itemId && <div role="dialog">{item?.item.product.name ?? 'Loading'}</div> }));
vi.mock('./AddToGroupSheet', () => ({ AddToGroupSheet: () => null }));
vi.mock('../restock/TargetEditor', () => ({ TargetEditor: () => null }));

function detail(id: string): ItemDetailData {
  return {
    history: { kind: 'product', id, productId: `product-${id}`, shelved: false, name: id, onHand: 0, pace: historyPace(), moves: [] },
    product: { id: `product-${id}`, name: id, category: '', unitOfMeasure: 'unit', createdAt: '', barcodes: [] },
    instances: [], group: null, groups: [], restock: null, categories: [],
  };
}

describe('shared item pane', () => {
  it('discards a late response when another item is selected', async () => {
    let resolveA: (data: ItemDetailData) => void = () => {};
    vi.mocked(loadItemDetail).mockImplementation((id) => id === 'a' ? new Promise((resolve) => { resolveA = resolve; }) : Promise.resolve(detail(id)));
    render(<MemoryRouter initialEntries={['/shopping']}><PaneHost showPane><ProductLink itemId="a">A</ProductLink><ProductLink itemId="b">B</ProductLink></PaneHost></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    fireEvent.click(screen.getByRole('link', { name: 'B' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('b');
    resolveA(detail('a'));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('b'));
  });
});
