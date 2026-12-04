import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Alert, Avatar, Badge, Combobox, Fieldset, NumberInput, Tabs, type ComboboxOption } from '@stockbot/ui/primitives';

const views = [
  { value: 'in', label: 'Stock in', rightSection: <Badge aria-hidden>3</Badge> },
  { value: 'out', label: 'Stock out' },
  { value: 'all', label: 'All' },
];

function ControlledTabs({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('in');
  return (
    <Tabs
      aria-label="Scan view"
      data={views}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('Tabs', () => {
  it('is a labelled tablist whose selected tab is the only one in the tab order', () => {
    render(<ControlledTabs />);
    expect(screen.getByRole('tablist', { name: 'Scan view' })).toBeInTheDocument();
    const stockIn = screen.getByRole('tab', { name: 'Stock in' });
    expect(stockIn).toHaveAttribute('aria-selected', 'true');
    expect(stockIn).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Stock out' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: 'Stock out' })).toHaveAttribute('tabindex', '-1');
  });

  it('selects a tab on press and moves with the arrow, Home and End keys', () => {
    const onChange = vi.fn();
    render(<ControlledTabs onChange={onChange} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stock out' }));
    expect(onChange).toHaveBeenLastCalledWith('out');
    expect(screen.getByRole('tab', { name: 'Stock out' })).toHaveAttribute('aria-selected', 'true');

    const list = screen.getByRole('tablist');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('all');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('in');
    fireEvent.keyDown(list, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('all');
    fireEvent.keyDown(list, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('in');
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('all');
  });
});

const fruit: ComboboxOption[] = [
  { value: 'a', label: 'Apples' },
  { value: 'b', label: 'Bananas' },
];

function Search({ options = fruit, onSubmit }: { options?: ComboboxOption[]; onSubmit: (value: string) => void }) {
  const [query, setQuery] = useState('');
  return (
    <Combobox
      label="Search products"
      value={query}
      onChangeText={setQuery}
      options={options}
      selectedValue="b"
      emptyMessage="No matching products."
      onOptionSubmit={onSubmit}
    />
  );
}

describe('Combobox', () => {
  it('opens a listbox of options on focus and closes it on blur', () => {
    render(<Search onSubmit={vi.fn()} />);
    const field = screen.getByRole('combobox', { name: 'Search products' });
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.focus(field);
    expect(field).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('listbox');
    expect(field).toHaveAttribute('aria-controls', list.id);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Apples', 'Bananas']);
    expect(screen.getByRole('option', { name: 'Bananas' })).toHaveAttribute('data-checked');

    fireEvent.blur(field);
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('highlights with the arrow keys and submits the highlighted option on Enter', () => {
    const onSubmit = vi.fn();
    render(<Search onSubmit={onSubmit} />);
    const field = screen.getByRole('combobox', { name: 'Search products' });
    fireEvent.focus(field);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const bananas = screen.getByRole('option', { name: 'Bananas' });
    expect(bananas).toHaveAttribute('aria-selected', 'true');
    expect(field).toHaveAttribute('aria-activedescendant', bananas.id);

    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('submits an option on press, and Escape closes without submitting', () => {
    const onSubmit = vi.fn();
    render(<Search onSubmit={onSubmit} />);
    const field = screen.getByRole('combobox', { name: 'Search products' });
    fireEvent.focus(field);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(field);
    fireEvent.click(screen.getByRole('option', { name: 'Apples' }));
    expect(onSubmit).toHaveBeenCalledWith('a');
  });

  it('shows the empty message when nothing matches', () => {
    render(<Search options={[]} onSubmit={vi.fn()} />);
    fireEvent.focus(screen.getByRole('combobox', { name: 'Search products' }));
    expect(screen.getByRole('listbox')).toHaveTextContent('No matching products.');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });
});

describe('Avatar', () => {
  it('shows the initials of the name when there is no picture', () => {
    const { container } = render(<Avatar name="rolled oats bulk" webHook="scan-entry-avatar" />);
    const avatar = container.querySelector("[data-ui~='scan-entry-avatar']");
    expect(avatar).toHaveAttribute('aria-hidden', 'true');
    expect(avatar).toHaveTextContent('RO');
  });

  it('shows the picture in place of the initials when there is one', () => {
    const { container } = render(<Avatar name="Oats" src="https://example.test/oats.png" webHook="pic" />);
    expect(container.querySelector("[data-ui~='pic']")).not.toHaveTextContent('O');
  });
});

describe('Fieldset', () => {
  it('is a group named by its legend', () => {
    render(<Fieldset legend="Add as a new item"><input aria-label="Name" /></Fieldset>);
    const group = screen.getByRole('group', { name: 'Add as a new item' });
    expect(group).toContainElement(screen.getByRole('textbox', { name: 'Name' }));
  });
});

describe('Alert icon and Badge aria-hidden', () => {
  it('renders the icon beside the message', () => {
    render(<Alert icon={<span data-testid="mark">!</span>}>Saved</Alert>);
    expect(screen.getByTestId('mark')).toBeInTheDocument();
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('keeps a hidden count badge out of the tab name', () => {
    render(<ControlledTabs />);
    expect(screen.getByRole('tab', { name: 'Stock in' })).toHaveTextContent('Stock in3');
  });
});

describe('NumberInput whole numbers', () => {
  it('keeps the whole part of a typed decimal', () => {
    const onChange = vi.fn();
    render(<NumberInput aria-label="Unit count" allowDecimal={false} min={1} defaultValue={3} onChange={onChange} />);
    const field = screen.getByRole('textbox', { name: 'Unit count' });
    fireEvent.change(field, { target: { value: '2.5' } });
    expect(field).toHaveValue('2');
    expect(onChange).toHaveBeenLastCalledWith(2);
  });
});
