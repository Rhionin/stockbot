import { expect } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

/** Reveals the link suggestions and search that a stock-out card hides until asked; a no-op once open. */
export const openLinkOptions = async (scope?: HTMLElement) => {
  const q = scope ? within(scope) : screen;
  await waitFor(() => {
    expect(
      q.queryByRole('button', { name: "It's an item I already have" }) ?? q.queryByRole('button', { name: 'Hide' }),
    ).not.toBeNull();
  });
  const open = q.queryByRole('button', { name: "It's an item I already have" });
  if (open) fireEvent.click(open);
  await waitFor(() => expect(q.getByRole('button', { name: 'Hide' })).toBeInTheDocument());
};
