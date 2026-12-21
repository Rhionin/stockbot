import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { installFakeBackend } from '../../test/fakeBackend';
import { StockActions } from './StockActions';

const backend = () => installFakeBackend().on('DELETE', /^\/api\/moves\//, {});
const sent = (b: ReturnType<typeof installFakeBackend>, method: string, path: string) =>
  b.requests.filter((r) => r.method === method && r.path === path);

const mount = (onHand = 2) => {
  const onHandChange = vi.fn();
  render(
    <>
      <ToastHost />
      <StockActions itemId="item-1" productName="Milk" onHand={onHand} unit="carton" onHandChange={onHandChange} />
    </>,
  );
  return { onHandChange };
};

describe('StockActions', () => {
  it('shows the on-hand count in its unit beside Stock in and Stock out, with no date field', () => {
    backend();
    mount(2);

    expect(screen.getByText('2 cartons')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stock in' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Stock out' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Add expiration' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Expiration date/)).not.toBeInTheDocument();
  });

  it('disables Stock out and says why when nothing is on hand', () => {
    backend();
    mount(0);

    const stockOut = screen.getByRole('button', { name: 'Stock out' });
    expect(stockOut).toBeDisabled();
    expect(stockOut).toHaveAccessibleDescription('There is nothing on hand.');
    expect(screen.getByText('None')).toBeInTheDocument();
  });

  it('shows the count with both actions off while details load, and sends nothing when pressed', () => {
    const fake = backend();
    render(<StockActions itemId="item-1" productName="Milk" onHand={2} unit="carton" onHandChange={vi.fn()} disabled />);

    expect(screen.getByText('2 cartons')).toBeInTheDocument();
    const stockIn = screen.getByRole('button', { name: 'Stock in' });
    const stockOut = screen.getByRole('button', { name: 'Stock out' });
    expect(stockIn).toBeDisabled();
    expect(stockOut).toBeDisabled();
    fireEvent.click(stockIn);
    fireEvent.click(stockOut);
    expect(fake.requests).toEqual([]);
  });

  it('stocks in one unit without a date and undoes it through its own move', async () => {
    const fake = backend().on('POST', '/api/inventory/item-1/instances', { id: 'inst-1', itemId: 'item-1', moveId: 'move-in-1' });
    const { onHandChange } = mount(2);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stock in' })); });
    expect(onHandChange).toHaveBeenLastCalledWith(1);
    expect(await screen.findByText('Added 1 Milk.')).toBeInTheDocument();
    expect(sent(fake, 'POST', '/api/inventory/item-1/instances')[0]?.body).toEqual({});

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    await waitFor(() => expect(onHandChange).toHaveBeenLastCalledWith(-1));
    expect(sent(fake, 'DELETE', '/api/moves/move-in-1')).toHaveLength(1);
  });

  it('stocks out one unit and undoes that use', async () => {
    const fake = backend().on('POST', '/api/inventory/item-1/stock-out', { stockOutMoveId: 'move-out-1' });
    const { onHandChange } = mount(2);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stock out' })); });
    expect(onHandChange).toHaveBeenLastCalledWith(-1);
    expect(await screen.findByText('Took out 1 Milk.')).toBeInTheDocument();
    expect(sent(fake, 'POST', '/api/inventory/item-1/stock-out')).toHaveLength(1);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    await waitFor(() => expect(onHandChange).toHaveBeenLastCalledWith(1));
    expect(sent(fake, 'DELETE', '/api/moves/move-out-1')).toHaveLength(1);
  });

  it('offers no Undo when the server returns no move to undo', async () => {
    const fake = backend().on('POST', '/api/inventory/item-1/instances', { id: 'inst-1', itemId: 'item-1' });
    mount(2);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stock in' })); });
    expect(await screen.findByText('Added 1 Milk.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(fake.requests.filter((r) => r.method === 'DELETE')).toEqual([]);
  });
});
