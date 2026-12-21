import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PaneHost } from './PaneHost';
import { ProductLink } from './ProductLink';
import { clearItemTarget } from '../../api/client';
import { loadItemDetail, type ItemDetailData } from './loadItemDetail';
import { historyPace } from '../../testFixtures/wire';

vi.mock('./loadItemDetail', () => ({ loadItemDetail: vi.fn() }));
vi.mock('../../api/client', async (original) => ({ ...await original<typeof import('../../api/client')>(), listSuggestions: vi.fn().mockResolvedValue([]), setItemTarget: vi.fn().mockResolvedValue(undefined), clearItemTarget: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./ItemDetailSheet', () => ({ ItemDetailSheet: ({ itemId, item, historyRevision }: { itemId: string | null; item: { item: { product: { name: string } } } | null; historyRevision?: number }) => itemId && <div role="dialog">{item?.item.product.name ?? 'Loading'}<span data-testid="history-revision">{historyRevision}</span></div> }));
vi.mock('./AddToGroupSheet', () => ({ AddToGroupSheet: () => null }));
vi.mock('../restock/TargetEditor', () => ({ TargetEditor: ({ onSave, explain }: { onSave: (t: never) => Promise<void>; explain?: React.ReactNode }) => <><button onClick={() => { void onSave({} as never); }}>Save target</button>{explain}</> }));

function detail(id: string): ItemDetailData {
  return {
    history: { kind: 'product', id, productId: `product-${id}`, shelved: false, name: id, onHand: 0, pace: historyPace(), reason: { kind: 'rate', buy: 0, target: 0, need: 0, onHand: 0, months: 0, owed: 0 }, moves: [] },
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

  it('reloads the restock history after a target is saved', async () => {
    vi.mocked(loadItemDetail).mockImplementation((id) => Promise.resolve(detail(id)));
    render(<MemoryRouter initialEntries={['/shopping']}><PaneHost showPane><ProductLink itemId="a">A</ProductLink></PaneHost></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    await screen.findByRole('dialog');
    const before = Number(screen.getByTestId('history-revision').textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Save target' }));
    await waitFor(() => expect(Number(screen.getByTestId('history-revision').textContent)).toBeGreaterThan(before));
  });

  it('reloads the restock history after clearing a target to use the broader one', async () => {
    const restock = {
      itemId: 'a', productId: 'p', name: 'A', unit: 'ea', target: {}, level: 'product', sourceLabel: 'Product', valueLabel: '2',
      rowSource: 'product', chain: [], useAction: 'Use category target', categories: [], setLabel: 'Set',
    } as unknown as ItemDetailData['restock'];
    vi.mocked(loadItemDetail).mockImplementation((id) => Promise.resolve({ ...detail(id), restock }));
    render(<MemoryRouter initialEntries={['/shopping']}><PaneHost showPane><ProductLink itemId="a">A</ProductLink></PaneHost></MemoryRouter>);
    fireEvent.click(screen.getByRole('link', { name: 'A' }));
    await screen.findByRole('dialog');
    const before = Number(screen.getByTestId('history-revision').textContent);
    fireEvent.click(await screen.findByRole('button', { name: 'Use category target' }));
    await waitFor(() => expect(clearItemTarget).toHaveBeenCalledWith('a'));
    await waitFor(() => expect(Number(screen.getByTestId('history-revision').textContent)).toBeGreaterThan(before));
  });
});
