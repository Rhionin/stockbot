import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadItemDetail } from './loadItemDetail';
import { historyPace } from '../../testFixtures/wire';
import { getItemHistory, getProduct, getRestock, listGroups, listItemInstances } from '../../api/client';

vi.mock('../../api/client', () => ({
  getItemHistory: vi.fn(), getProduct: vi.fn(), getRestock: vi.fn(),
  listGroups: vi.fn(), listItemInstances: vi.fn(),
}));

describe('loadItemDetail', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getItemHistory).mockResolvedValue({ kind: 'product', id: 'item', productId: 'product', shelved: false, name: 'Beans', onHand: 0, pace: historyPace(), reason: { kind: 'rate', buy: 0, target: 0, need: 0, onHand: 0, months: 0, owed: 0 }, moves: [] });
    vi.mocked(getProduct).mockResolvedValue({ id: 'product', name: 'Beans', category: '', unitOfMeasure: 'can', createdAt: '', barcodes: [] });
    vi.mocked(listItemInstances).mockResolvedValue([]);
    vi.mocked(listGroups).mockResolvedValue([]);
    vi.mocked(getRestock).mockResolvedValue(null);
  });

  it('loads product data only after the scoped item read succeeds', async () => {
    vi.mocked(getItemHistory).mockRejectedValue(new Error('not found'));
    await expect(loadItemDetail('foreign')).rejects.toThrow('not found');
    expect(getProduct).not.toHaveBeenCalled();
    expect(listItemInstances).not.toHaveBeenCalled();
    expect(listGroups).not.toHaveBeenCalled();
    expect(getRestock).not.toHaveBeenCalled();
  });

  it('opens a wiped item without requesting a restock block', async () => {
    vi.mocked(getItemHistory).mockResolvedValue({ kind: 'product', id: 'item', productId: 'product', shelved: true, name: 'Beans', onHand: 0, pace: historyPace(), reason: { kind: 'rate', buy: 0, target: 0, need: 0, onHand: 0, months: 0, owed: 0 }, moves: [] });
    const result = await loadItemDetail('item');
    expect(result.product.name).toBe('Beans');
    expect(result.restock).toBeNull();
    expect(getRestock).not.toHaveBeenCalled();
  });
});
