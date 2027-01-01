import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoresSection } from './StoresSection';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const stores = [
  { id: 'a', name: 'Aldi', kind: 'physical', position: 0, linkedProvider: null },
  { id: 'b', name: 'Bashas', kind: 'physical', position: 1, linkedProvider: null },
];

// Every store write fails with a Stockbot error; reads succeed.
function stubFailingWrites() {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/stores' && method === 'GET') {
      return Promise.resolve(json({ stores, defaultStoreId: null, lookupsEnabled: false, canConnect: false }));
    }
    if (url.endsWith('/removal-preview')) {
      return Promise.resolve(json({ storeId: 'a', openLines: 0, runOverrides: 0, usualChoices: 0, personChoices: 0, checkedItems: 0, tripsKept: 0, isDefault: false, isLinked: false }));
    }
    if (url.startsWith('/api/stores')) {
      return Promise.resolve(json({ error: 'That store name is already taken.', code: 'invalid_input' }, 400));
    }
    return Promise.resolve(json({}, 404));
  }));
}

// The error belongs to the control when both sit in the same block of the section.
const besideControl = (alert: HTMLElement, control: HTMLElement) => {
  const block = alert.parentElement!;
  expect(block.contains(control)).toBe(true);
  expect(block.closest('section')).toBe(screen.getByRole('region', { name: 'Stores' }));
  expect(block).not.toBe(block.closest('section'));
};

afterEach(() => vi.unstubAllGlobals());

describe('StoresSection errors', () => {
  it('shows a failed Add under the Add store row and keeps the typed name', async () => {
    stubFailingWrites();
    render(<StoresSection />);
    await screen.findByRole('group', { name: 'Bashas' });
    fireEvent.change(screen.getByLabelText('Add a store'), { target: { value: 'Aldi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add store' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('That store name is already taken.');
    besideControl(alert, screen.getByRole('button', { name: 'Add store' }));
    expect(screen.getByLabelText('Add a store')).toHaveValue('Aldi');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('shows a failed rename under that store', async () => {
    stubFailingWrites();
    render(<StoresSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Bashas' }));
    fireEvent.change(screen.getByLabelText('Name for Bashas'), { target: { value: 'Aldi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    const alert = await screen.findByRole('alert');
    besideControl(alert, screen.getByRole('group', { name: 'Bashas' }));
    expect(within(screen.getByRole('group', { name: 'Bashas' })).getByLabelText('Name for Bashas')).toHaveValue('Aldi');
  });

  it('shows a failed reorder under the store that moved', async () => {
    stubFailingWrites();
    render(<StoresSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move Bashas up' }));

    const alert = await screen.findByRole('alert');
    besideControl(alert, screen.getByRole('group', { name: 'Bashas' }));
    expect(alert.parentElement!.contains(screen.getByRole('group', { name: 'Aldi' }))).toBe(false);
  });

  it('shows a failed removal inside the confirmation', async () => {
    stubFailingWrites();
    render(<StoresSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Aldi' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove store' }));

    const alert = await screen.findByRole('alert');
    besideControl(alert, screen.getByRole('button', { name: 'Remove store' }));
    expect(screen.getByText(/^Remove Aldi\?/)).toBeInTheDocument();
  });
});
