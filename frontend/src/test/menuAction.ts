import { act, fireEvent, screen } from '@testing-library/react';

/**
 * Presses a menu item and waits for its action. A menu owns a history entry while open, so
 * its item runs once that entry has been stepped back off the history, on a popstate.
 */
export async function pressMenuItem(name: string | RegExp) {
  const stepped = new Promise<void>((resolve) => {
    window.addEventListener('popstate', () => resolve(), { once: true });
  });
  fireEvent.click(screen.getByRole('menuitem', { name }));
  await act(async () => {
    await stepped;
  });
}
