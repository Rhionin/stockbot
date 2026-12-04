import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NumberInput, SegmentedControl, Select, Switch, type NumberInputValue } from '@stockbot/ui/primitives';

function Amount(props: Partial<React.ComponentProps<typeof NumberInput>>) {
  const [value, setValue] = useState<NumberInputValue>(3);
  return (
    <>
      <NumberInput label="Months" value={value} onChange={setValue} min={1} max={12} {...props} />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}

describe('NumberInput', () => {
  it('takes digits and reports a number', () => {
    render(<Amount />);
    const field = screen.getByRole('textbox', { name: 'Months' });
    fireEvent.change(field, { target: { value: '7' } });
    expect(screen.getByTestId('value')).toHaveTextContent('7');
    expect(field).toHaveValue('7');
  });

  it('refuses letters and, without allowDecimal, a point, keeping the whole part of a decimal', () => {
    render(<Amount allowDecimal={false} />);
    const field = screen.getByRole('textbox', { name: 'Months' });
    fireEvent.change(field, { target: { value: '4x' } });
    fireEvent.change(field, { target: { value: '3.' } });
    expect(field).toHaveValue('3');
    expect(screen.getByTestId('value')).toHaveTextContent('3');
    fireEvent.change(field, { target: { value: '4.5' } });
    expect(field).toHaveValue('4');
    expect(screen.getByTestId('value')).toHaveTextContent('4');
  });

  it('pulls an out-of-range number into range on blur, then reports the text', () => {
    const onBlur = vi.fn();
    render(<Amount onBlur={onBlur} />);
    const field = screen.getByRole('textbox', { name: 'Months' });
    fireEvent.change(field, { target: { value: '40' } });
    expect(screen.getByTestId('value')).toHaveTextContent('40');
    fireEvent.blur(field);
    expect(field).toHaveValue('12');
    expect(screen.getByTestId('value')).toHaveTextContent('12');
    expect(onBlur).toHaveBeenCalledWith('12');
  });

  it('leaves an out-of-range number alone when clamping is off', () => {
    render(<Amount clampBehavior="none" />);
    const field = screen.getByRole('textbox', { name: 'Months' });
    fireEvent.change(field, { target: { value: '40' } });
    fireEvent.blur(field);
    expect(field).toHaveValue('40');
  });

  it('steps with the arrow keys inside the range', () => {
    render(<Amount value={undefined} defaultValue={11} />);
    const field = screen.getByRole('textbox', { name: 'Months' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field).toHaveValue('12');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field).toHaveValue('12');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field).toHaveValue('11');
  });
});

function Picker({ allowDeselect = false }: { allowDeselect?: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  return (
    <>
      <Select
        label="Unit"
        placeholder="Choose a unit"
        allowDeselect={allowDeselect}
        data={['oz', { value: 'floz', label: 'fl oz' }]}
        value={value}
        onChange={setValue}
      />
      <output data-testid="unit">{String(value)}</output>
    </>
  );
}

describe('Select', () => {
  it('is a labelled combobox whose choice reports its value', () => {
    render(<Picker />);
    const select = screen.getByRole('combobox', { name: 'Unit' });
    fireEvent.change(select, { target: { value: 'floz' } });
    expect(screen.getByTestId('unit')).toHaveTextContent('floz');
    expect(select).toHaveDisplayValue('fl oz');
  });

  it('keeps the placeholder out of reach once a choice is made, unless deselecting is allowed', () => {
    const { unmount } = render(<Picker />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Unit' }), { target: { value: 'oz' } });
    expect(screen.queryByRole('option', { name: 'Choose a unit' })).not.toBeInTheDocument();
    unmount();
    render(<Picker allowDeselect />);
    const select = screen.getByRole('combobox', { name: 'Unit' });
    fireEvent.change(select, { target: { value: 'oz' } });
    fireEvent.change(select, { target: { value: '' } });
    expect(screen.getByTestId('unit')).toHaveTextContent('null');
  });
});

function Direction() {
  const [value, setValue] = useState('in');
  return (
    <SegmentedControl
      aria-label="Scan direction"
      value={value}
      onChange={setValue}
      data={[{ value: 'in', label: 'Stock In' }, { value: 'unset', label: 'Unset' }, { value: 'out', label: 'Stock Out' }]}
    />
  );
}

describe('SegmentedControl', () => {
  it('is a radio group with one tab stop that arrow keys move', () => {
    render(<Direction />);
    expect(screen.getByRole('radiogroup', { name: 'Scan direction' })).toBeInTheDocument();
    const stockIn = screen.getByRole('radio', { name: 'Stock In' });
    expect(stockIn).toBeChecked();
    expect(stockIn).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Unset' })).toHaveAttribute('tabindex', '-1');
    stockIn.focus();
    fireEvent.keyDown(stockIn, { key: 'ArrowLeft' });
    const stockOut = screen.getByRole('radio', { name: 'Stock Out' });
    expect(stockOut).toBeChecked();
    expect(document.activeElement).toBe(stockOut);
  });

  it('selects a segment on press', () => {
    render(<Direction />);
    fireEvent.click(screen.getByRole('radio', { name: 'Unset' }));
    expect(screen.getByRole('radio', { name: 'Unset' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Stock In' })).not.toBeChecked();
  });
});

describe('Switch', () => {
  it('is a named switch that toggles, and does not toggle when disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Switch label="Let me contribute" checked={false} onChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: 'Let me contribute' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
    onChange.mockClear();
    rerender(<Switch label="Let me contribute" checked={false} onChange={onChange} disabled />);
    fireEvent.click(screen.getByRole('switch', { name: 'Let me contribute' }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
