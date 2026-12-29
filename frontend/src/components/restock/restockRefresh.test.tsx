import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnreachableError, OFFLINE_SENTENCE } from '@stockbot/shared/contract';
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

import { ApiError } from '../../api/client';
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
    api.renameCategory.mockRejectedValue(new ApiError(500, 'internal error: sqlite busy'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Treats' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't rename the category. Try again.");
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
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't merge the categories. Try again.");
    expect(screen.getByRole('heading', { name: 'Snacks' })).toBeInTheDocument();
  });

  it('says a failed delete left the category in place', async () => {
    api.deleteCategory.mockRejectedValue(new Error('x'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete category…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't delete the category, so it's still here. Try again.");
    expect(screen.getByRole('heading', { name: 'Snacks' })).toBeInTheDocument();
  });

  it('shows an error when the Don\'t restock preview fails', async () => {
    api.previewCategoryTarget.mockRejectedValue(new Error('no preview'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Don't restock/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't check what would stop. Try again.");
  });

  it('shows the offline sentence when a rename cannot reach the server', async () => {
    api.renameCategory.mockRejectedValue(new UnreachableError());
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Treats' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(OFFLINE_SENTENCE);
  });

  it('keeps a Stockbot-coded message from the server', async () => {
    api.deleteCategory.mockRejectedValue(new ApiError(409, 'That category still has a target.', 'category_in_use'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete category…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That category still has a target.');
  });

  it('holds Save as loading and sends one rename when pressed twice', async () => {
    const pending = deferred<RestockSnapshot>();
    api.renameCategory.mockReturnValue(pending.promise);
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Treats' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const save = await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toHaveAttribute('data-loading'));
    fireEvent.click(save);
    expect(api.renameCategory).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(snapshot(category('a', 'Treats'))); await pending.promise; });
  });

  it('disables the merge buttons while a merge is pending', async () => {
    const pending = deferred<RestockSnapshot>();
    api.mergeCategory.mockReturnValue(pending.promise);
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge into' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drinks' }));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Drinks' })).toBeDisabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drinks' }));
    expect(api.mergeCategory).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(snapshot(category('b', 'Drinks'))); await pending.promise; });
  });

  it('keeps the Stop dialog open with an error when confirming fails', async () => {
    api.previewCategoryTarget.mockResolvedValue({ title: 'Stop restocking Snacks?', body: 'This stops it.', confirm: 'Stop restocking', stop: [], keep: [] });
    api.setCategoryTarget.mockRejectedValue(new Error('raw failure'));
    renderCategory();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Don't restock/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop restocking' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't stop restocking. Try again.");
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(dialog).getByRole('button', { name: 'Stop restocking' })).toBeEnabled();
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
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't add those items. Try again.");
    expect(screen.getByRole('checkbox', { name: /Snacks two/ })).not.toBeChecked();
  });
});

describe('SuggestionsPage dismiss', () => {
  it('shows a failed Not now beside the card', async () => {
    api.getCategorySuggestions.mockResolvedValue([{
      category: 'Snacks', new: true, freshOnly: false,
      items: [{ itemId: 's1', name: 'Snacks one', reason: '', checked: true, source: 'name' }],
    }]);
    api.dismissCategorySuggestions.mockRejectedValue(new Error('raw'));
    render(<SuggestionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't dismiss this suggestion. Try again.");
    expect(screen.getByRole('checkbox', { name: /Snacks one/ })).toBeChecked();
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
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't create the category. Try again.");
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Pets');
  });

  it('says a failed delete left the category in place', async () => {
    api.deleteCategory.mockRejectedValue(new Error('gone wrong'));
    render(<MemoryRouter><RestockSettings /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Snacks' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete category…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't delete the category, so it's still here. Try again.");
    expect(screen.getByText('Snacks')).toBeInTheDocument();
  });
});
