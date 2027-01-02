import type { ReactElement } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChangeAmountWithSkipConfirm } from './ChangeAmountWithSkipConfirm';
import { mockPhoneLayout } from '../../test/phoneLayout';
import type { AmountMath } from './amountMath';

const restock = {
  household: { kind: 'months' as const, value: 2 },
  householdLabel: '2 months',
  appliesTo: 1,
  itemCount: 1,
  items: [{
    itemId: 'tea',
    productId: 'p1',
    name: 'Green Tea',
    unit: 'boxes',
    target: { kind: 'amount' as const, value: 2 },
    level: 'low',
    sourceLabel: '',
    valueLabel: '2',
    rowSource: '',
    chain: [],
    categories: [],
    setLabel: '',
  }],
  categories: [],
  notRestocked: 0,
  suggestionCount: 0,
};

const renderConfirm = (ui: ReactElement) => render(ui);

describe('ChangeAmountWithSkipConfirm', () => {
  it('shows inline nudge after saving 0', () => {
    renderConfirm(
      <ChangeAmountWithSkipConfirm
        productName="Green Tea"
        entryId="line-1"
        line={{ itemId: 'tea', productName: 'Green Tea' }}
        restock={restock}
        defaultQuantity={0}
        inputKey="line-1-0-true"
        showInlineConfirm
        onBlurSave={vi.fn()}
        nudge={{ onDontRestock: vi.fn() }}
      />,
    );
    expect(screen.getByText('Skipped for this trip. It comes back next trip.')).toBeInTheDocument();
    expect(screen.getByText("Don't want it back next trip?")).toBeInTheDocument();
  });

  it('shows the inline confirm without the nudge when restock has no target row', () => {
    renderConfirm(
      <ChangeAmountWithSkipConfirm
        productName="Green Tea"
        entryId="line-1"
        line={{ itemId: 'tea', productName: 'Green Tea' }}
        restock={{ ...restock, items: [] }}
        defaultQuantity={0}
        inputKey="line-1-0-true"
        showInlineConfirm
        onBlurSave={vi.fn()}
        nudge={{ onDontRestock: vi.fn() }}
      />,
    );
    expect(screen.getByText('Skipped for this trip. It comes back next trip.')).toBeInTheDocument();
    expect(screen.queryByText("Don't want it back next trip?")).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "Don't restock Green Tea" })).not.toBeInTheDocument();
  });

  it('removes the nudge when the skip is undone', () => {
    const { rerender } = renderConfirm(
      <ChangeAmountWithSkipConfirm
        productName="Green Tea"
        entryId="line-1"
        line={{ itemId: 'tea', productName: 'Green Tea' }}
        restock={restock}
        defaultQuantity={0}
        inputKey="line-1-0-true"
        showInlineConfirm
        onBlurSave={vi.fn()}
        nudge={{ onDontRestock: vi.fn() }}
      />,
    );
    expect(screen.getByText("Don't want it back next trip?")).toBeInTheDocument();
    rerender(
      <ChangeAmountWithSkipConfirm
        productName="Green Tea"
        entryId="line-1"
        line={{ itemId: 'tea', productName: 'Green Tea' }}
        restock={restock}
        defaultQuantity={2}
        inputKey="line-1-2-false"
        showInlineConfirm={false}
        onBlurSave={vi.fn()}
        nudge={{ onDontRestock: vi.fn() }}
      />,
    );
    expect(screen.queryByText("Don't want it back next trip?")).not.toBeInTheDocument();
  });

  describe('stepper', () => {
    afterEach(() => vi.useRealTimers());

    const renderStepper = (defaultQuantity = 2, onBlurSave = vi.fn()) => {
      render(
        <ChangeAmountWithSkipConfirm
          productName="Rolled oats"
          entryId="line-1"
          line={{ itemId: 'oats', productName: 'Rolled oats' }}
          restock={null}
          defaultQuantity={defaultQuantity}
          inputKey={`line-1-${defaultQuantity}`}
          showInlineConfirm={false}
          onBlurSave={onBlurSave}
        />,
      );
      return onBlurSave;
    };
    const more = () => screen.getByRole('button', { name: 'One more Rolled oats' });
    const less = () => screen.getByRole('button', { name: 'One less Rolled oats' });
    const value = () => screen.getByRole('textbox', { name: 'Amount for Rolled oats' });

    it('is one labelled group with named buttons and a numeric text value', () => {
      renderStepper();
      expect(screen.getByRole('group', { name: 'Amount for Rolled oats' })).toBeInTheDocument();
      expect(value()).toHaveValue('2');
      expect(value()).toHaveAttribute('inputmode', 'numeric');
      expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    });

    it('batches quick presses into one save with the final value', () => {
      vi.useFakeTimers();
      const onSave = renderStepper(2);
      fireEvent.click(more());
      fireEvent.click(more());
      fireEvent.click(less());
      expect(value()).toHaveValue('3');
      act(() => { vi.advanceTimersByTime(599); });
      expect(onSave).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(1); });
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith('3');
    });

    it('five quick taps make one save', () => {
      vi.useFakeTimers();
      const onSave = renderStepper(1);
      for (let i = 0; i < 5; i += 1) fireEvent.click(more());
      act(() => { vi.advanceTimersByTime(2000); });
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith('6');
    });

    it('disables the minus button at 0', () => {
      renderStepper(0);
      expect(less()).toBeDisabled();
      expect(more()).toBeEnabled();
    });

    it('saves 0 after stepping down to it so the skip confirm can show', () => {
      vi.useFakeTimers();
      const onSave = renderStepper(1);
      fireEvent.click(less());
      expect(less()).toBeDisabled();
      act(() => { vi.advanceTimersByTime(600); });
      expect(onSave).toHaveBeenCalledWith('0');
    });

    it('steps by one with the arrow keys', () => {
      renderStepper(2);
      fireEvent.keyDown(value(), { key: 'ArrowUp' });
      expect(value()).toHaveValue('3');
      fireEvent.keyDown(value(), { key: 'ArrowDown' });
      fireEvent.keyDown(value(), { key: 'ArrowDown' });
      expect(value()).toHaveValue('1');
    });

    it('saves a typed value on blur, once', () => {
      vi.useFakeTimers();
      const onSave = renderStepper(2);
      fireEvent.change(value(), { target: { value: '7' } });
      fireEvent.blur(value());
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith('7');
      act(() => { vi.advanceTimersByTime(2000); });
      expect(onSave).toHaveBeenCalledTimes(1);
    });
  });

  describe('on a phone', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const renderOnPhone = ({ defaultQuantity = 2, showInlineConfirm = false, onBlurSave = vi.fn(), math = null as AmountMath | null, unit = '' } = {}) => {
      mockPhoneLayout();
      const props = {
        productName: 'Rolled oats',
        entryId: 'line-1',
        line: { itemId: 'oats', productName: 'Rolled oats' },
        restock: null,
        showInlineConfirm,
        onBlurSave,
        math,
        unit,
      };
      const view = render(
        <ChangeAmountWithSkipConfirm {...props} defaultQuantity={defaultQuantity} inputKey={`line-1-${defaultQuantity}`} />,
      );
      const rerenderSaved = (quantity: number) => view.rerender(
        <ChangeAmountWithSkipConfirm {...props} defaultQuantity={quantity} inputKey={`line-1-${quantity}`} />,
      );
      return { onBlurSave, rerenderSaved };
    };
    const chip = () => screen.getByRole('button', { name: /^Change amount for Rolled oats/ });
    const sheet = () => screen.queryByRole('dialog', { name: 'Rolled oats to buy' });

    it('shows the amount as a small chip, with no stepper in the row', () => {
      renderOnPhone({ defaultQuantity: 5 });
      expect(chip()).toHaveTextContent('Buy 5');
      expect(chip()).toHaveAccessibleName('Change amount for Rolled oats, now 5');
      expect(screen.queryByRole('button', { name: 'One more Rolled oats' })).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Amount for Rolled oats' })).not.toBeInTheDocument();
      expect(sheet()).not.toBeInTheDocument();
    });

    it('opens a sheet with the stepper, and Done saves the new amount once', () => {
      vi.useFakeTimers();
      const { onBlurSave } = renderOnPhone({ defaultQuantity: 2 });
      fireEvent.click(chip());
      expect(sheet()).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'One more Rolled oats' }));
      fireEvent.click(screen.getByRole('button', { name: 'One more Rolled oats' }));
      expect(chip()).toHaveTextContent('Buy 4');
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(sheet()).not.toBeInTheDocument();
      expect(onBlurSave).toHaveBeenCalledTimes(1);
      expect(onBlurSave).toHaveBeenCalledWith('4');
      act(() => { vi.advanceTimersByTime(2000); });
      expect(onBlurSave).toHaveBeenCalledTimes(1);
      expect(chip()).toHaveTextContent('Buy 4');
    });

    it('saves nothing when the sheet closes without a change', () => {
      vi.useFakeTimers();
      const { onBlurSave } = renderOnPhone({ defaultQuantity: 3 });
      fireEvent.click(chip());
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      act(() => { vi.advanceTimersByTime(2000); });
      expect(onBlurSave).not.toHaveBeenCalled();
      expect(chip()).toHaveTextContent('Buy 3');
    });

    it('keeps the sheet open while a save comes back from the server', () => {
      vi.useFakeTimers();
      const { onBlurSave, rerenderSaved } = renderOnPhone({ defaultQuantity: 2 });
      fireEvent.click(chip());
      fireEvent.click(screen.getByRole('button', { name: 'One more Rolled oats' }));
      act(() => { vi.advanceTimersByTime(600); });
      expect(onBlurSave).toHaveBeenCalledWith('3');
      rerenderSaved(3);
      expect(sheet()).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Amount for Rolled oats' })).toHaveValue('3');
      expect(chip()).toHaveTextContent('Buy 3');
    });

    it('shows what is at home, the target and the gap to it, in the item\'s unit', () => {
      renderOnPhone({ defaultQuantity: 4, unit: 'packs', math: { onHand: 2, target: 6, targetNote: 'your target', suggested: 4 } });
      fireEvent.click(chip());
      const rows = within(sheet()!).getAllByRole('term').map((term) => `${term.textContent} = ${term.nextElementSibling?.textContent}`);
      expect(rows).toEqual(['At home = 2 packs', 'Targetyour target = 6 packs', 'To reach target = 4 packs']);
      expect(within(sheet()!).getByRole('status')).toHaveTextContent("You'll have 6 packs after this trip.");
    });

    it('updates what you will have as you change the amount', () => {
      renderOnPhone({ defaultQuantity: 4, unit: 'packs', math: { onHand: 2, target: 6, targetNote: 'your target', suggested: 4 } });
      fireEvent.click(chip());
      fireEvent.click(screen.getByRole('button', { name: 'One more Rolled oats' }));
      expect(within(sheet()!).getByRole('status')).toHaveTextContent("You'll have 7 packs after this trip.");
      // The target and the suggestion stay put, so the sum still shows where the 4 came from.
      expect(within(sheet()!).getByText('To reach target').nextElementSibling).toHaveTextContent('4 packs');
    });

    it('shows just the stepper when there is no sum to show', () => {
      renderOnPhone({ defaultQuantity: 4 });
      fireEvent.click(chip());
      expect(within(sheet()!).queryByText('Target')).not.toBeInTheDocument();
      expect(within(sheet()!).queryByText(/You'll have/)).not.toBeInTheDocument();
      expect(within(sheet()!).getByRole('textbox', { name: 'Amount for Rolled oats' })).toHaveValue('4');
    });

    it('still says the line is skipped after stepping down to 0', () => {
      renderOnPhone({ defaultQuantity: 0, showInlineConfirm: true });
      expect(chip()).toHaveTextContent('Buy 0');
      expect(screen.getByText('Skipped for this trip. It comes back next trip.')).toBeVisible();
    });
  });
});
