import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategorySummary, RestockSnapshot, SuggestionCard } from '../../restock/types';

const api = vi.hoisted(() => ({
  getRestock: vi.fn(),
  renameCategory: vi.fn(),
  mergeCategory: vi.fn(),
  deleteCategory: vi.fn(),
  createCategory: vi.fn(),
  previewCategoryTarget: vi.fn(),
  setCategoryTarget: vi.fn(),
  setHouseholdTarget: vi.fn(),
  getCategorySuggestions: vi.fn(),
  applyCategorySuggestions: vi.fn(),
  dismissCategorySuggestions: vi.fn(),
}));

vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), ...api }));

import { CategoryPage } from './CategoryPage';
import { RestockSettings } from './RestockSettings';
import { SuggestionsPage } from './SuggestionsPage';

const category = (id: string, name: string): CategorySummary => ({
  id, name, items: 0, ownTargets: 0, valueLabel: '3 months', sourceLabel: 'Household default',
});

const snapshot = (...cats: CategorySummary[]): RestockSnapshot => ({
  household: { kind: 'months', value: 3 },
  householdLabel: '3 months',
  appliesTo: 0,
  itemCount: 0,
  items: [],
  categories: cats,
  notRestocked: 0,
  suggestionCount: 0,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function Switcher() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => void navigate('/inventory/categories/b')}>go to B</button>;
}

function renderCategory(path = '/inventory/categories/a') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Switcher />
      <Routes><Route path="/inventory/categories/:id" element={<CategoryPage />} /></Routes>
    </MemoryRouter>,
  );
}

const refresh = () => act(() => { window.dispatchEvent(new Event('stockbot:item-changed')); });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  api.getRestock.mockResolvedValue(snapshot(category('a', 'Snacks'), category('b', 'Drinks')));
});

describe('CategoryPage refresh', () => {
  it('keeps the typed target when a pane change refreshes the page', async () => {
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: /Set for Snacks/ }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: 'Months' });
    fireEvent.change(input, { target: { value: '7' } });
    expect(input).toHaveValue('7');
    const before = api.getRestock.mock.calls.length;
    refresh();
    await waitFor(() => expect(api.getRestock.mock.calls.length).toBe(before + 1));
    expect(screen.queryByLabelText('Loading category')).toBeNull();
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(screen.getByRole('dialog')).getByRole('textbox', { name: 'Months' })).toHaveValue('7');
  });

  it('keeps the Rename dialog open and its text through a refresh', async () => {
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByLabelText('Name');
    fireEvent.change(input, { target: { value: 'Treats' } });
    refresh();
    await waitFor(() => expect(api.getRestock).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText('Loading category')).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveValue('Treats');
  });

  it('does not let a slow load for category A replace category B', async () => {
    const slow = deferred<RestockSnapshot>();
    api.getRestock.mockReturnValueOnce(slow.promise);
    renderCategory();
    fireEvent.click(screen.getByRole('button', { name: 'go to B' }));
    expect(await screen.findByRole('heading', { name: 'Drinks' })).toBeInTheDocument();
    await act(async () => { slow.resolve(snapshot(category('a', 'Snacks'))); await slow.promise; });
    expect(screen.getByRole('heading', { name: 'Drinks' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Snacks' })).toBeNull();
  });

  it('shows a rename failure inside the dialog and keeps the typed name', async () => {
    api.renameCategory.mockRejectedValue(new Error('boom'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Treats' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('boom');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Treats');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('shows a merge failure inside the dialog', async () => {
    api.mergeCategory.mockRejectedValue(new Error('conflict'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge into' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drinks' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('conflict');
    expect(screen.getByRole('heading', { name: 'Snacks' })).toBeInTheDocument();
  });

  it('says a failed delete left the category in place', async () => {
    api.deleteCategory.mockRejectedValue(new Error('x'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete category…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('x');
    expect(screen.getByRole('heading', { name: 'Snacks' })).toBeInTheDocument();
  });

  it('shows an error when the Don\'t restock preview fails', async () => {
    api.previewCategoryTarget.mockRejectedValue(new Error('no preview'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Don't restock/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no preview');
  });
});

describe('SuggestionsPage', () => {
  const card = (name: string): SuggestionCard => ({
    category: name,
    new: true,
    freshOnly: false,
    items: [
      { itemId: `${name}-1`, name: `${name} one`, reason: '', checked: true, source: 'name' },
      { itemId: `${name}-2`, name: `${name} two`, reason: '', checked: true, source: 'name' },
    ],
  });

  it('keeps choices on other cards after adding one, with no loader', async () => {
    api.getCategorySuggestions.mockResolvedValueOnce([card('Snacks'), card('Drinks')]).mockResolvedValue([card('Drinks')]);
    api.applyCategorySuggestions.mockResolvedValue(undefined);
    render(<SuggestionsPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Drinks two/ }));
    expect(screen.getByRole('checkbox', { name: /Drinks two/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to Snacks' }));
    expect(screen.queryByLabelText('Loading suggestions')).toBeNull();
    await waitFor(() => expect(screen.queryByText('Snacks')).toBeNull());
    expect(screen.getByRole('checkbox', { name: /Drinks one/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Drinks two/ })).not.toBeChecked();
  });

  it('shows a failed add beside the card and keeps the choices', async () => {
    api.getCategorySuggestions.mockResolvedValue([card('Snacks')]);
    api.applyCategorySuggestions.mockRejectedValue(new Error('nope'));
    render(<SuggestionsPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Snacks two/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 to Snacks' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nope');
    expect(screen.getByRole('checkbox', { name: /Snacks two/ })).not.toBeChecked();
  });
});

describe('RestockSettings', () => {
  it('shows Try again when the restock load fails', async () => {
    api.getRestock.mockRejectedValueOnce(new Error('down')).mockResolvedValue(snapshot(category('a', 'Snacks')));
    render(<MemoryRouter><RestockSettings /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load restock settings.");
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Snacks')).toBeInTheDocument();
  });

  it('keeps the New category dialog and its name when create fails', async () => {
    api.createCategory.mockRejectedValue(new Error('exists'));
    render(<MemoryRouter><RestockSettings /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: '+ New category' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Pets' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const dialog = await screen.findByRole('dialog', { name: 'New category' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('exists');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Pets');
  });

  it('says a failed delete left the category in place', async () => {
    api.deleteCategory.mockRejectedValue(new Error('gone wrong'));
    render(<MemoryRouter><RestockSettings /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete category…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('gone wrong');
    expect(screen.getByText('Snacks')).toBeInTheDocument();
  });
});
