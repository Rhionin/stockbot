import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchField } from '@stockbot/ui/primitives';

function Host({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <SearchField
      label="Search things"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('SearchField', () => {
  it('is a search box named by its hidden label', () => {
    render(<Host />);
    const box = screen.getByRole('searchbox', { name: 'Search things' });
    expect(box).toHaveAttribute('type', 'search');
    expect(box).toHaveAttribute('autocomplete', 'off');
    expect(screen.queryByText('Search things')).not.toBeInTheDocument();
  });

  it('shows the clear button only once there is text', () => {
    render(<Host />);
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'pea' } });
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument();
  });

  it('clears on click, reports the empty search and keeps focus in the field', () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    const box = screen.getByRole('searchbox');
    fireEvent.change(box, { target: { value: 'pea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(box).toHaveValue('');
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(box).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Clear search' })).not.toBeInTheDocument();
  });

  it('clears on Escape only when there is text', () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    const box = screen.getByRole('searchbox');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: 'pea' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveValue('');
    expect(onChange).toHaveBeenLastCalledWith('');
  });
});
