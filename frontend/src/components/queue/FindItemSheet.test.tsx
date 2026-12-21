import { describe, expect, it, vi } from 'vitest';
import { ToastHost } from '@stockbot/ui/primitives';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { installFakeBackend } from '../../test/fakeBackend';
import { FindItemSheet } from './FindItemSheet';
import type { ProductSearchHit } from '@stockbot/shared/types';

vi.mock('../inventory/AddItemSheet', () => ({
  AddItemSheet: ({
    onCreated,
    onClose,
  }: {
    onCreated: (result: { id: string; name: string; itemId: string }, mode: 'stock_in' | 'stock_out') => void | Promise<void>;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Add an item">
      <button
        type="button"
        onClick={() => {
          void onCreated({ id: 'prod-new', name: 'Berry jam', itemId: 'item-new' }, 'stock_out');
          onClose();
        }}
      >
        Mock create
      </button>
    </div>
  ),
}));

const hit: ProductSearchHit = {
  productId: 'prod-oats',
  itemId: 'item-oats',
  name: 'Quick oats',
  onHand: 0,
};

const renderSheet = (direction: 'stock_in' | 'stock_out' = 'stock_out') => {
  const onInventoryChanged = vi.fn();
  const onClose = vi.fn();
  render(
    <>
      <ToastHost />
      <FindItemSheet
        opened
        direction={direction}
        onClose={onClose}
        onInventoryChanged={onInventoryChanged}
      />
    </>,
  );
  return { onInventoryChanged, onClose };
};

const undoneMoves = (backend: ReturnType<typeof installFakeBackend>) =>
  backend.requests.filter((r) => r.method === 'DELETE' && r.path.startsWith('/api/moves/')).map((r) => r.path.slice('/api/moves/'.length));

const seed = (hits: ProductSearchHit[], backfill: { stockInMoveId: string; stockOutMoveId: string }, itemId: string) =>
  installFakeBackend()
    .on('GET', '/api/products/search', hits)
    .on('POST', '/api/products/prod-oats/item', { itemId: 'item-oats' })
    .on('POST', `/api/inventory/${itemId}/stock-out`, { backfill })
    .on('DELETE', /^\/api\/moves\//, {});

describe('FindItemSheet backfill undo', () => {
  it('undoes stock-out before stock-in from inline none-on-hand confirm', async () => {
    const backend = seed([hit], { stockInMoveId: 'move-in', stockOutMoveId: 'move-out' }, 'item-oats');
    renderSheet();
    const dialog = screen.getByRole('dialog', { name: 'Find an item' });
    fireEvent.change(within(dialog).getByLabelText('Find an item'), { target: { value: 'quick' } });
    await waitFor(() => expect(within(dialog).getByText('Quick oats')).toBeVisible());
    fireEvent.click(within(dialog).getByText('Quick oats'));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Add it and take it out' })).toBeVisible());
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add it and take it out' }));
    });
    const undoButton = await screen.findByRole('button', { name: 'Undo' });
    expect(backend.requests.find((r) => r.path === '/api/inventory/item-oats/stock-out')?.body).toEqual({ backfill: true });
    await act(async () => {
      fireEvent.click(undoButton);
    });
    await waitFor(() => expect(undoneMoves(backend)).toHaveLength(2));
    expect(undoneMoves(backend)).toEqual(['move-out', 'move-in']);
  });

  it('undoes stock-out before stock-in after Add named stock-out flow', async () => {
    const backend = seed([], { stockInMoveId: 'move-in-2', stockOutMoveId: 'move-out-2' }, 'item-new');
    renderSheet();
    const dialog = screen.getByRole('dialog', { name: 'Find an item' });
    fireEvent.change(within(dialog).getByLabelText('Find an item'), { target: { value: 'berry' } });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Add "berry"' })).toBeVisible());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add "berry"' }));
    const addDialog = await screen.findByRole('dialog', { name: 'Add an item' });
    fireEvent.click(within(addDialog).getByRole('button', { name: 'Mock create' }));
    const undoButton = await screen.findByRole('button', { name: 'Undo' });
    expect(backend.requests.find((r) => r.path === '/api/inventory/item-new/stock-out')?.body).toEqual({ backfill: true });
    await act(async () => {
      fireEvent.click(undoButton);
    });
    await waitFor(() => expect(undoneMoves(backend)).toHaveLength(2));
    expect(undoneMoves(backend)).toEqual(['move-out-2', 'move-in-2']);
  });
});
