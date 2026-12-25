import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Burger, Button, Menu, MenuItem, Modal } from '@stockbot/ui/primitives';
import { pressMenuItem } from '../test/menuAction';

function depth(): number {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && 'stockbotDepth' in state && typeof state.stockbotDepth === 'number' ? state.stockbotDepth : 0;
}

function popstate(): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener('popstate', () => resolve(), { once: true });
  });
}

async function goBack() {
  const stepped = popstate();
  window.history.back();
  await act(async () => {
    await stepped;
  });
}

function Page({ onItem = () => undefined }: { onItem?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onPress={() => setOpen(true)}>Open sheet</Button>
      <Modal opened={open} onClose={() => setOpen(false)} title="Sheet">
        <Menu target={(props) => <Burger {...props} opened={false} aria-label="Sheet menu" />}>
          <MenuItem onPress={onItem}>Do it</MenuItem>
        </Menu>
      </Modal>
      <Menu target={(props) => <Burger {...props} opened={false} aria-label="Page menu" />}>
        <MenuItem onPress={onItem}>Page action</MenuItem>
      </Menu>
    </>
  );
}

describe('overlays and the history stack', () => {
  it('closes a dialog on back and leaves the page where it was', async () => {
    render(<Page />);
    const before = window.location.href;
    fireEvent.click(screen.getByRole('button', { name: 'Open sheet' }));
    expect(await screen.findByRole('dialog', { name: 'Sheet' })).toBeInTheDocument();
    expect(depth()).toBe(1);

    await goBack();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(window.location.href).toBe(before);
    expect(depth()).toBe(0);
  });

  it('steps its own entry off when closed with Escape, so back has no ghost entry to visit', async () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'Open sheet' }));
    await screen.findByRole('dialog', { name: 'Sheet' });
    const settled = popstate();
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => {
      await settled;
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(depth()).toBe(0);
  });

  it('closes only the menu on back when a menu is open inside a dialog', async () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'Open sheet' }));
    await screen.findByRole('dialog', { name: 'Sheet' });
    fireEvent.click(screen.getByRole('button', { name: 'Sheet menu' }));
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    expect(depth()).toBe(2);

    await goBack();
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Sheet' })).toBeInTheDocument();
    expect(depth()).toBe(1);

    await goBack();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('skips the dialog entry on back when a dialog action closed it and changed route', async () => {
    function Leaving() {
      const [open, setOpen] = useState(true);
      return (
        <Modal opened={open} onClose={() => setOpen(false)} title="Leaving">
          <Button
            onPress={() => {
              setOpen(false);
              window.history.pushState({}, '', '/created');
            }}
          >
            Create
          </Button>
        </Modal>
      );
    }
    const origin = window.location.pathname;
    render(<Leaving />);
    await screen.findByRole('dialog', { name: 'Leaving' });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(window.location.pathname).toBe('/created');

    await goBack();
    await waitFor(() => expect(window.location.pathname).toBe(origin));
    await waitFor(() => expect(depth()).toBe(0));
  });

  it('runs a menu item only after the menu entry is gone, so a route change stacks on the page', async () => {
    const seen: number[] = [];
    const onItem = vi.fn(() => {
      seen.push(depth());
      window.history.pushState({}, '', '/elsewhere');
    });
    render(<Page onItem={onItem} />);
    fireEvent.click(screen.getByRole('button', { name: 'Page menu' }));
    await screen.findByRole('menu');
    expect(depth()).toBe(1);
    const lengthOpen = window.history.length;

    await pressMenuItem('Page action');
    expect(onItem).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0]);
    expect(window.location.pathname).toBe('/elsewhere');
    expect(window.history.length).toBe(lengthOpen);
    await goBack();
    expect(window.location.pathname).not.toBe('/elsewhere');
  });
});
