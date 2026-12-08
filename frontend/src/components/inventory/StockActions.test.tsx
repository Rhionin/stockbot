import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastHost } from '@stockbot/ui/primitives';
import { StockActions } from './StockActions';

const addItemInstance = vi.fn<(...args: unknown[]) => unknown>();
const stockOutItem = vi.fn<(...args: unknown[]) => unknown>();
const undoMove = vi.fn<(...args: unknown[]) => unknown>();

vi.mock('../../api/client', () => ({
  addItemInstance: (...args: unknown[]) => addItemInstance(...args),
  stockOutItem: (...args: unknown[]) => stockOutItem(...args),
  undoMove: (...args: unknown[]) => undoMove(...args),
}));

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
  beforeEach(() => {
    vi.clearAllMocks();
    undoMove.mockResolvedValue({});
  });

  it('shows the on-hand count in its unit beside Stock in and Stock out, with no date field', () => {
    mount(2);

    expect(screen.getByText('2 cartons')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stock in' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Stock out' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Add expiration' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Expiration date/)).not.toBeInTheDocument();
  });

  it('disables Stock out and says why when nothing is on hand', () => {
    mount(0);

    const stockOut = screen.getByRole('button', { name: 'Stock out' });
    expect(stockOut).toBeDisabled();
    expect(stockOut).toHaveAccessibleDescription('There is nothing on hand.');
    expect(screen.getByText('None')).toBeInTheDocument();
  });

  it('shows the count with both actions off while details load, and sends nothing when pressed', () => {
    render(<StockActions itemId="item-1" productName="Milk" onHand={2} unit="carton" onHandChange={vi.fn()} disabled />);

    expect(screen.getByText('2 cartons')).toBeInTheDocument();
    const stockIn = screen.getByRole('button', { name: 'Stock in' });
    const stockOut = screen.getByRole('button', { name: 'Stock out' });
    expect(stockIn).toBeDisabled();
    expect(stockOut).toBeDisabled();
    fireEvent.click(stockIn);
    fireEvent.click(stockOut);
    expect(addItemInstance).not.toHaveBeenCalled();
    expect(stockOutItem).not.toHaveBeenCalled();
  });

  it('stocks in one unit without a date and undoes it through its own move', async () => {
    addItemInstance.mockResolvedValue({ id: 'inst-1', itemId: 'item-1', moveId: 'move-in-1' });
    const { onHandChange } = mount(2);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stock in' })); });
    expect(addItemInstance).toHaveBeenCalledWith('item-1');
    expect(onHandChange).toHaveBeenLastCalledWith(1);
    expect(await screen.findByText('Added 1 Milk.')).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(undoMove).toHaveBeenCalledWith('move-in-1');
    await waitFor(() => expect(onHandChange).toHaveBeenLastCalledWith(-1));
  });

  it('stocks out one unit and undoes that use', async () => {
    stockOutItem.mockResolvedValue({ stockOutMoveId: 'move-out-1' });
    const { onHandChange } = mount(2);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stock out' })); });
    expect(stockOutItem).toHaveBeenCalledWith('item-1');
    expect(onHandChange).toHaveBeenLastCalledWith(-1);
    expect(await screen.findByText('Took out 1 Milk.')).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(undoMove).toHaveBeenCalledWith('move-out-1');
    await waitFor(() => expect(onHandChange).toHaveBeenLastCalledWith(1));
  });

  it('offers no Undo when the server returns no move to undo', async () => {
    addItemInstance.mockResolvedValue({ id: 'inst-1', itemId: 'item-1' });
    mount(2);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stock in' })); });
    expect(await screen.findByText('Added 1 Milk.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(undoMove).not.toHaveBeenCalled();
  });
});
