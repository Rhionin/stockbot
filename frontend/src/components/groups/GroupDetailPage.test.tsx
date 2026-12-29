import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastHost, cleanToasts } from '@stockbot/ui/primitives';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { GroupMember, GroupRule, InventoryItem, Product, ProductGroup } from '@stockbot/shared/types';
import { ListViewProvider } from '../inventory/ListViewProvider';
import { GroupDetailPage } from './GroupDetailPage';
import { goalTarget } from './syntheticGroup';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const member = (productId: string, name: string, onHand: number): GroupMember => ({ productId, itemId: `item-${productId}`, name, onHand, sizeKind: null, size: null });

const baseGroup = (): ProductGroup => ({
  id: 'g1',
  name: 'Gatorade powder',
  rule: 'same_as_ran_out',
  ruleConfirmed: false,
  members: [
    member('punch', 'Fruit punch thirst quencher powder', 2),
    member('thirst', 'Thirst Quencher Powder', 4),
  ],
  runningLow: false,
  target: null,
  defaultKind: 'months',
  defaultMonths: 3,
  amountAvailable: false,
  amountUnit: null,
  amountBlockers: [],
  version: 'v-test',
  usage: null,
});

const product = (id: string, name: string): Product => ({
  id,
  name,
  category: 'Drinks',
  unitOfMeasure: 'canister',
  createdAt: '2026-01-01T00:00:00Z',
});

const inventoryRow = (id: string, name: string, count: number): InventoryItem => ({
  item: {
    id: `item-${id}`,
    userId: 'user-1',
    productId: id,
    product: { id, name, category: 'Drinks', unitOfMeasure: 'canister' },
    targetQuantity: null,
    createdAt: '2026-01-01T00:00:00Z',
    replenishmentMode: 'target',
  },
  instanceCount: count,
  nearExpiryCount: 0,
  expiredCount: 0,
  needsAttention: false,
});

function InventoryLanding() {
  const location = useLocation();
  return <p>Inventory{location.search}</p>;
}

const defaultDetailGets = (current: ProductGroup) => (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  if (url === `/api/groups/${current.id}` && method === 'GET') return json(current);
  if (url === '/api/groups' && method === 'GET') return json([current]);
  if (url === '/api/products' && method === 'GET') return json([]);
  if (url === '/api/inventory') return json([]);
  if (url === '/api/settings/supply') return json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' });
  if (url.startsWith('/api/products/')) return json({ barcodes: [] });
  return undefined;
};

const renderDetail = (
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) => {
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(handler(String(input), init))));
  return render(
    // env="test" disables Popover hideDetached. Mantine 8+ turns that on,
    // and jsdom elements have no box, so the rule sheet's options never open.
<>
      <ToastHost />
      <ListViewProvider>
        <MemoryRouter initialEntries={['/groups/g1']}>
          <Routes>
            <Route path="/groups/:id" element={<GroupDetailPage />} />
            <Route path="/inventory" element={<InventoryLanding />} />
          </Routes>
        </MemoryRouter>
      </ListViewProvider>
    </>,
  );
};

describe('GroupDetailPage', () => {
  it('opens the rule sheet from the badge and shows the saved rule', async () => {
    let current = baseGroup();
    const calls: { url: string; method: string; body?: string }[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([product('glacier', 'Gatorade Glacier Freeze')]);
      if (url === '/api/inventory') return json([inventoryRow('glacier', 'Gatorade Glacier Freeze', 1)]);
      if (url.startsWith('/api/products/')) return json({ barcodes: ['052000340075'] });
      if (url === '/api/groups/preview') {
        return json({ productId: 'punch', because: 'Same as what ran out', buy: 1, explain: 'Buy the powder that ran out.' });
      }
      if (url === '/api/groups/g1/rule' && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { rule: string; pinnedProductId: string };
        current = { ...current, rule: body.rule as GroupRule, pinnedProductId: body.pinnedProductId, ruleConfirmed: true };
        return json(current);
      }
      if (url === '/api/groups/g1/target' && method === 'PUT') return json(current);
      throw new Error(`Unexpected ${method} ${url}`);
    });

    expect(await screen.findByRole('button', { name: /3 mo default/ })).toBeInTheDocument();
    expect(screen.getByText('KEEP ON HAND')).toBeInTheDocument();
    const emptyMeter = screen.getByRole('meter', { name: 'Stock on hand' });
    expect(within(emptyMeter).getByText('No sizes listed')).toBeInTheDocument();
    expect(emptyMeter).toHaveAttribute('aria-valuenow', '0');
    expect(emptyMeter).toHaveAttribute('aria-valuemax', '1');
    expect(emptyMeter).toHaveAttribute('aria-valuetext', 'No sizes listed');
    expect(screen.getByRole('button', { name: 'Pick a rule' })).toBeInTheDocument();
    // The rule's detail is the pill's tooltip: in the page as its description, hidden until hover or focus.
    expect(screen.getByText('Still using Same product until you pick a rule.')).not.toBeVisible();
    expect(screen.queryByRole('button', { name: 'Change target' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Ounces')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /3 mo default/ }));
    expect(screen.getByLabelText('Months')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use the household default' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use the account window' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Pick a rule' }));
    const picker = await screen.findByRole('dialog', { name: 'What to buy next' });
    expect(within(picker).getByRole('radio', { name: 'Same product' })).toBeChecked();
    expect(within(picker).getByText('Rebuy the exact product you used last.')).toBeInTheDocument();
    expect(within(picker).getByText('Always buy one product.')).toBeInTheDocument();
    expect(within(picker).getByText('Lowest price per ounce.')).toBeInTheDocument();
    expect(within(picker).queryByText(/Next trip:/)).not.toBeInTheDocument();
    expect(within(picker).queryByText(/Now:/)).not.toBeInTheDocument();
    expect(within(picker).queryByRole('combobox', { name: 'Keep on hand' })).not.toBeInTheDocument();
    expect(within(picker).queryByText(/kind/)).not.toBeInTheDocument();
    expect(within(picker).queryByText(/ran out/)).not.toBeInTheDocument();

    fireEvent.click(within(picker).getByRole('radio', { name: 'Favorite' }));
    const productSelect = within(picker).getByRole('combobox', { name: 'Product' });
    const punch = within(productSelect).getByRole<HTMLOptionElement>('option', { name: 'Fruit punch thirst quencher powder' });
    fireEvent.change(productSelect, { target: { value: punch.value } });
    fireEvent.click(within(picker).getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Change rule, Fruit punch thirst quencher powder' })).toBeInTheDocument();
    expect(screen.queryByText('When this runs out, always buy Fruit punch thirst quencher powder.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pick a rule' })).not.toBeInTheDocument();
    const saved = calls.find((call) => call.url === '/api/groups/g1/rule');
    expect(JSON.parse(saved?.body ?? '{}')).toEqual({
      rule: 'favorite',
      pinnedProductId: 'punch',
      confirm: true,
    });
  });

  it('adds an ungrouped product and asks which target to keep when supply settings differ', async () => {
    let current = baseGroup();
    let membersPosts = 0;
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') {
        return json([current, {
          id: 'g2',
          name: 'Milk',
          rule: 'favorite',
          ruleConfirmed: true,
          members: [member('milk', 'Whole Milk', 1)],
          runningLow: false,
        }]);
      }
      if (url === '/api/products' && method === 'GET') {
        return json([
          product('punch', 'Fruit punch thirst quencher powder'),
          product('glacier', 'Gatorade Glacier Freeze'),
          product('lemon', 'Lemonade powder'),
          product('milk', 'Whole Milk'),
        ]);
      }
      if (url === '/api/inventory') {
        return json([
          inventoryRow('punch', 'Fruit punch thirst quencher powder', 2),
          inventoryRow('glacier', 'Gatorade Glacier Freeze', 1),
          inventoryRow('milk', 'Whole Milk', 1),
        ]);
      }
      if (url.startsWith('/api/products/')) return json({ barcodes: [] });
      if (url === '/api/groups/g1/members' && method === 'POST') {
        membersPosts += 1;
        const body = JSON.parse(String(init?.body)) as { productIds: string[]; target?: { clear?: boolean } };
        if (membersPosts === 1) {
          return json({
            error: 'Choose what this group should keep on hand.',
            code: 'target_decision_required',
            members: [{ productId: 'glacier', name: 'Gatorade Glacier Freeze', quantity: 12 }],
          }, 409);
        }
        expect(body.productIds).toEqual(['glacier']);
        expect(body.target).toEqual({ clear: true });
        current = {
          ...current,
          members: [...current.members, member('glacier', 'Gatorade Glacier Freeze', 1)],
        };
        return json(current);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Add a product' }));
    expect(await screen.findByRole('checkbox', { name: 'Gatorade Glacier Freeze · 1 on hand' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Lemonade powder' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Fruit punch/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Whole Milk/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'gatorade' } });
    expect(screen.queryByRole('checkbox', { name: 'Lemonade powder' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gatorade Glacier Freeze · 1 on hand' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to this group' }));

    expect(await screen.findByText('These products have their own supply setting. Which should the whole group use?')).toBeInTheDocument();
    expect(screen.getByText('Gatorade Glacier Freeze: 12 items on its own')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep the account window' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep 24 ounces' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep the household default' }));

    expect(await screen.findByText('Gatorade Glacier Freeze')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /Gatorade Glacier Freeze/ })).not.toBeInTheDocument());
    expect(membersPosts).toBe(2);
  });

  it('keeps a 6 month group target instead of clearing it', async () => {
    let current: ProductGroup = {
      ...baseGroup(),
      target: goalTarget({ kind: 'months', value: 6, unit: 'months', status: 'ok' }),
    };
    const bodies: { productIds: string[]; target?: { windowMonths?: number; clear?: boolean } }[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([product('glacier', 'Gatorade Glacier Freeze')]);
      if (url === '/api/inventory') return json([inventoryRow('glacier', 'Gatorade Glacier Freeze', 1)]);
      if (url.startsWith('/api/products/')) return json({ barcodes: [] });
      if (url === '/api/groups/g1/members' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { productIds: string[]; target?: { windowMonths?: number } };
        bodies.push(body);
        if (!body.target) {
          return json({
            error: 'Choose what this group should keep on hand.',
            code: 'target_decision_required',
            members: [{ productId: 'glacier', name: 'Gatorade Glacier Freeze', quantity: 4, amount: 48, dimension: 'mass' }],
          }, 409);
        }
        current = {
          ...current,
          members: [...current.members, member('glacier', 'Gatorade Glacier Freeze', 1)],
        };
        return json(current);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Add a product' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Gatorade Glacier Freeze · 1 on hand' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to this group' }));

    expect(await screen.findByRole('button', { name: "Keep the group's 6 months" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use 48 ounces (from Gatorade Glacier Freeze)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Keep the group's 6 months" }));

    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.target).toEqual({ kind: 'months', value: 6 });
  });

  it('sends a member quantity and dimension, and cancel sends nothing', async () => {
    const current = baseGroup();
    const posts: { productIds: string[]; target?: { quantity?: number; dimension?: string } }[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([product('glacier', 'Gatorade Glacier Freeze')]);
      if (url === '/api/inventory') return json([inventoryRow('glacier', 'Gatorade Glacier Freeze', 1)]);
      if (url.startsWith('/api/products/')) return json({ barcodes: [] });
      if (url === '/api/groups/g1/members' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { productIds: string[]; target?: { quantity?: number; dimension?: string } };
        posts.push(body);
        if (!body.target) {
          return json({
            error: 'Choose what this group should keep on hand.',
            code: 'target_decision_required',
            members: [{ productId: 'glacier', name: 'Gatorade Glacier Freeze', quantity: 4, amount: 48, dimension: 'mass' }],
          }, 409);
        }
        return json({
          ...current,
          quantity: body.target.quantity,
          dimension: body.target.dimension,
          members: [...current.members, member('glacier', 'Gatorade Glacier Freeze', 1)],
        });
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Add a product' }));
    const checkbox = await screen.findByRole('checkbox', { name: 'Gatorade Glacier Freeze · 1 on hand' });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Add to this group' }));

    expect(await screen.findByText('Gatorade Glacier Freeze: 4 on hand (48 ounces)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use 48 ounces (from Gatorade Glacier Freeze)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByText('These products have their own supply setting. Which should the whole group use?')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Gatorade Glacier Freeze · 1 on hand' })).toBeChecked();
    expect(posts).toHaveLength(1);
    expect(posts[0]?.target).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Add to this group' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use 48 ounces (from Gatorade Glacier Freeze)' }));

    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[0]?.target).toBeUndefined();
    expect(posts[1]?.target).toBeUndefined();
    expect(posts[2]?.target).toEqual({ kind: 'amount', value: 48 });
  });

  it('keeps the typed group name when a refresh lands while Rename is open', async () => {
    let current = baseGroup();
    let groupLoads = 0;
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/groups/g1' && method === 'GET') { groupLoads += 1; return json(current); }
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([]);
      if (url === '/api/inventory') return json([]);
      if (url.startsWith('/api/products/')) return json({ barcodes: [] });
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const renameDialog = await screen.findByRole('dialog', { name: 'Rename' });
    expect(within(renameDialog).getByLabelText('Name')).toHaveValue('Gatorade powder');
    fireEvent.change(within(renameDialog).getByLabelText('Name'), { target: { value: 'Sports powder' } });
    const before = groupLoads;
    current = { ...current, name: 'Gatorade mix' };
    window.dispatchEvent(new Event('stockbot:item-changed'));
    await waitFor(() => expect(groupLoads).toBe(before + 1));
    await screen.findByRole('heading', { name: 'Gatorade mix' });
    expect(within(screen.getByRole('dialog', { name: 'Rename' })).getByLabelText('Name')).toHaveValue('Sports powder');
  });

  it('still renames the group and moves a member', async () => {
    let current = baseGroup();
    const calls: { url: string; body?: string }[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') calls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') {
        return json([current, {
          id: 'g2',
          name: 'Drink mixes',
          rule: 'same_as_ran_out',
          ruleConfirmed: false,
          members: [],
          runningLow: false,
        }]);
      }
      if (url === '/api/products' && method === 'GET') return json([]);
      if (url === '/api/inventory') return json([]);
      if (url.startsWith('/api/products/')) return json({ barcodes: ['052000340075'] });
      if (url === '/api/groups/g1' && method === 'PATCH') {
        current = { ...current, name: 'Sports powder' };
        return json(current);
      }
      if (url === '/api/groups/g2/members' && method === 'POST') {
        current = { ...current, members: current.members.filter((item) => item.productId !== 'punch') };
        return json(current);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const renameDialog = await screen.findByRole('dialog', { name: 'Rename' });
    fireEvent.change(within(renameDialog).getByLabelText('Name'), { target: { value: 'Sports powder' } });
    fireEvent.click(within(renameDialog).getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('heading', { name: 'Sports powder' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove or move Fruit punch thirst quencher powder' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Drink mixes' }));
    await waitFor(() => expect(calls.some((call) => call.url === '/api/groups/g2/members')).toBe(true));
    const move = calls.find((call) => call.url === '/api/groups/g2/members');
    expect(JSON.parse(move?.body ?? '{}')).toEqual({ productIds: ['punch'], fromGroupId: 'g1' });
    await waitFor(() => expect(screen.queryByText('Fruit punch thirst quencher powder')).not.toBeInTheDocument());
  });

  it('fills the bin from ounces on hand and leaves it empty for months', async () => {
    let current: ProductGroup = {
      ...baseGroup(),
      target: goalTarget({ kind: 'amount', value: 48, unit: 'oz', status: 'ok' }),
      amountAvailable: true,
      amountUnit: 'oz',
      ruleConfirmed: true,
      members: [
        member('lemon', 'Gatorade Lemon-Lime', 1),
        member('glacier', 'Gatorade Glacier Freeze', 0),
      ],
    };
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([]);
      if (url === '/api/inventory') return json([]);
      if (url === '/api/settings/supply') return json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' });
      if (url === '/api/products/lemon') {
        return json({ barcodes: ['052000338881'], unitOfMeasure: 'canister', netAmount: 18.3, netUnit: 'oz' });
      }
      if (url === '/api/products/glacier') {
        return json({ barcodes: [], unitOfMeasure: 'canister', netAmount: 50.9, netUnit: 'oz' });
      }
      if (url === '/api/groups/g1/target' && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { kind?: string; value?: number; windowMonths?: number; clear?: boolean };
        current = {
          ...current,
          quantity: body.kind === 'months' || body.windowMonths !== undefined || body.clear ? undefined : current.quantity,
          dimension: body.kind === 'months' || body.windowMonths !== undefined || body.clear ? undefined : current.dimension,
          windowMonths: body.windowMonths,
          target: body.kind === 'months' && body.value !== undefined
            ? { kind: 'months', value: body.value, unit: 'months', status: 'ok', blockers: [] }
            : current.target,
        };
        return json(current);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    const stock = await screen.findByRole('meter', { name: 'Stock on hand' });
    expect(within(stock).getByText('18.3 oz on hand')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change rule, Same product' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '48 oz' })).toBeInTheDocument();
    expect(screen.getByText(/Fills in once usage is known/)).toBeInTheDocument();
    expect(stock).toHaveAttribute('aria-valuenow', '18.3');
    expect(stock).toHaveAttribute('aria-valuemax', '48');
    expect(stock).toHaveAttribute('aria-valuetext', '18.3 oz on hand');
    expect(screen.queryByText(/≈/)).not.toBeInTheDocument();
    expect(screen.getByText('18.3 oz canister, 1 on hand')).toBeInTheDocument();
    expect(screen.getByText('Barcode: 052000338881')).toBeInTheDocument();
    expect(screen.getByText('50.9 oz canister, none on hand')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '48 oz' }));
    fireEvent.click(screen.getByRole('radio', { name: /Months of supply/ }));
    fireEvent.change(screen.getByLabelText('Months'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: '3 mo' })).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Stock on hand' })).toHaveAttribute('aria-valuenow', '0');
  });

  it('recomputes the other end from the consumption rate', async () => {
    let current: ProductGroup = {
      ...baseGroup(),
      target: goalTarget({ kind: 'amount', value: 48, unit: 'oz', status: 'ok' }),
      amountAvailable: true,
      amountUnit: 'oz',
      usage: { perMonth: 16, unit: 'oz' },
      members: [member('lemon', 'Gatorade Lemon-Lime', 1)],
    };
    const saved: unknown[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([]);
      if (url === '/api/inventory') return json([]);
      if (url === '/api/settings/supply') return json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' });
      if (url === '/api/products/lemon') {
        return json({ barcodes: [], unitOfMeasure: 'canister', netAmount: 18.3, netUnit: 'oz' });
      }
      if (url === '/api/groups/g1/target' && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { kind?: string; value?: number; windowMonths?: number; quantity?: number; dimension?: string };
        saved.push(body);
        current = {
          ...current,
          quantity: body.kind === 'months' ? undefined : body.quantity ?? current.quantity,
          dimension: body.kind === 'months' ? undefined : body.dimension as ProductGroup['dimension'] ?? current.dimension,
          windowMonths: body.kind === 'months' ? body.value : body.windowMonths,
          target:
            body.kind === 'months' && body.value !== undefined
              ? { kind: 'months', value: body.value, unit: 'months', status: 'ok', blockers: [] }
              : current.target,
          usage: current.usage,
        };
        return json(current);
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    const stock = await screen.findByRole('meter', { name: 'Stock on hand' });
    expect(within(stock).getByText('18.3 oz on hand · ≈ 5 wks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '48 oz' })).toBeInTheDocument();
    expect(screen.getByText(/≈ 3 mo/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '48 oz' }));
    fireEvent.click(screen.getByRole('radio', { name: /Months of supply/ }));
    fireEvent.change(screen.getByLabelText('Months'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(saved).toEqual([{ kind: 'months', value: 6, expectedVersion: 'v-test' }]));
    expect(screen.getByRole('button', { name: '6 mo' })).toBeInTheDocument();
    expect(screen.getByText('≈ 6 mo')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Stock on hand' })).toBeInTheDocument();
  });

  it('splits don\'t-restock products out of the rotation and saves favor variety', async () => {
    let current: ProductGroup = {
      ...baseGroup(),
      rule: 'favor_variety',
      ruleConfirmed: true,
      quantity: 48,
      dimension: 'mass',
      members: [
        { ...member('plain', 'Kroger bran', 1), lastStockedAt: '2026-06-01T00:00:00Z' },
        { ...member('fancy', 'Lehi roller', 1), noRestock: true, lastStockedAt: '2024-01-01T00:00:00Z' },
        member('corn', 'Corn muffin', 0),
      ],
    };
    const calls: { url: string; body?: string }[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') calls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url === '/api/groups/g1' && method === 'GET') return json(current);
      if (url === '/api/groups' && method === 'GET') return json([current]);
      if (url === '/api/products' && method === 'GET') return json([]);
      if (url === '/api/inventory') return json([]);
      if (url === '/api/settings/supply') return json({ months: 3, opening: false, wipePhrase: 'WIPE INVENTORY' });
      if (url.startsWith('/api/products/')) {
        return json({ barcodes: [], unitOfMeasure: 'box', netAmount: 18, netUnit: 'oz' });
      }
      if (url === '/api/groups/g1/members/plain/restock' && method === 'PUT') {
        current = {
          ...current,
          members: current.members.map((item) => (item.productId === 'plain' ? { ...item, noRestock: true } : item)),
        };
        return json(current);
      }
      if (url === '/api/groups/g1/rule' && method === 'PUT') return json(current);
      throw new Error(`Unexpected ${method} ${url}`);
    });

    expect(await screen.findByRole('heading', { name: 'In rotation' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Not restocked' })).toBeInTheDocument();
    expect(screen.getByText('Next up: Corn muffin · rotates through 2')).toBeInTheDocument();
    expect(screen.getByText('⊘ no restock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change rule, Favor variety' })).toBeInTheDocument();
    const stock = screen.getByRole('meter', { name: 'Stock on hand' });
    expect(stock).toHaveAttribute('aria-valuenow', '36');

    fireEvent.click(screen.getByRole('button', { name: 'Remove or move Kroger bran' }));
    expect(await screen.findByRole('menuitem', { name: /Don't restock/ })).toBeInTheDocument();
    expect(screen.getByText('Stays in the group and counts toward stock')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /Don't restock/ }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/restock'))).toBe(true));
    expect(JSON.parse(calls.find((call) => call.url.endsWith('/restock'))?.body ?? '{}')).toEqual({ noRestock: true });

    fireEvent.click(screen.getByRole('button', { name: 'Change rule, Favor variety' }));
    const picker = await screen.findByRole('dialog', { name: 'What to buy next' });
    expect(within(picker).getByRole('radio', { name: 'Favor variety' })).toBeChecked();
    expect(within(picker).getByText("Rotate to the product you've had least recently.")).toBeInTheDocument();
    expect(within(picker).getByText('Products marked "Don\'t restock" are skipped.')).toBeInTheDocument();
  });

  it('opens delete confirmation from the actions menu and cancel skips DELETE', async () => {
    const current = baseGroup();
    const deletes: string[] = [];
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      const preset = defaultDetailGets(current)(url, init);
      if (preset) return preset;
      if (url === '/api/groups/g1' && method === 'DELETE') {
        deletes.push(url);
        return json({});
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: `Actions for ${current.name}` }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete group…' }));

    const dialog = await screen.findByRole('dialog', { name: `Delete ${current.name}?` });
    expect(within(dialog).getByText(
      'Your 2 products stay in inventory with their current stock on hand. They will no longer share a group target or rotation rule.',
    )).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Delete ${current.name}?` })).not.toBeInTheDocument());
    expect(deletes).toHaveLength(0);
  });

  it('shows singular and empty-group reassurance copy in the delete dialog', async () => {
    const oneMember: ProductGroup = {
      ...baseGroup(),
      name: 'Solo bin',
      members: [member('solo', 'Only product', 1)],
    };
    renderDetail((url, init) => {
      const preset = defaultDetailGets(oneMember)(url, init);
      if (preset) return preset;
      throw new Error(`Unexpected ${init?.method ?? 'GET'} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Solo bin' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete group…' }));
    const soloDialog = await screen.findByRole('dialog', { name: 'Delete Solo bin?' });
    expect(within(soloDialog).getByText(
      'Your 1 product stays in inventory with their current stock on hand. They will no longer share a group target or rotation rule.',
    )).toBeInTheDocument();
    fireEvent.click(within(soloDialog).getByRole('button', { name: 'Cancel' }));

    const emptyGroup: ProductGroup = {
      ...baseGroup(),
      name: 'Empty bin',
      members: [],
    };
    renderDetail((url, init) => {
      const preset = defaultDetailGets(emptyGroup)(url, init);
      if (preset) return preset;
      throw new Error(`Unexpected ${init?.method ?? 'GET'} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Empty bin' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete group…' }));
    const emptyDialog = await screen.findByRole('dialog', { name: 'Delete Empty bin?' });
    expect(within(emptyDialog).getByText("This empty group will be removed. Your inventory won't change.")).toBeInTheDocument();
  });

  it('deletes the group, shows a toast, and returns to grouped inventory', async () => {
    cleanToasts();
    const current: ProductGroup = {
      ...baseGroup(),
      name: 'Pasta Sauce',
      members: [member('jar', 'Marinara', 2)],
    };
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      const preset = defaultDetailGets(current)(url, init);
      if (preset) return preset;
      if (url === '/api/groups/g1' && method === 'DELETE') return json({});
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Pasta Sauce' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete group…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Pasta Sauce?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    expect(await screen.findByText('Inventory?filter=groups')).toBeInTheDocument();
    expect(await screen.findByText('Deleted Pasta Sauce. Items stay in inventory.')).toBeInTheDocument();
    cleanToasts();
  });

  it('keeps the delete dialog open on failure, allows retry, and navigates after success', async () => {
    let attempts = 0;
    const current = baseGroup();
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      const preset = defaultDetailGets(current)(url, init);
      if (preset) return preset;
      if (url === '/api/groups/g1' && method === 'DELETE') {
        attempts += 1;
        if (attempts === 1) return json({ error: 'Group is locked' }, 409);
        return json({});
      }
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: `Actions for ${current.name}` }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete group…' }));
    const dialog = await screen.findByRole('dialog', { name: `Delete ${current.name}?` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Group is locked');
    expect(screen.queryByText('Inventory?filter=groups')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(await screen.findByText('Inventory?filter=groups')).toBeInTheDocument();
  });

  it('shows a fallback delete error and closes the dialog on cancel', async () => {
    const current = baseGroup();
    renderDetail((url, init) => {
      const method = init?.method ?? 'GET';
      const preset = defaultDetailGets(current)(url, init);
      if (preset) return preset;
      if (url === '/api/groups/g1' && method === 'DELETE') return json({}, 500);
      throw new Error(`Unexpected ${method} ${url}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: `Actions for ${current.name}` }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete group…' }));
    const dialog = await screen.findByRole('dialog', { name: `Delete ${current.name}?` });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete group' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Something went wrong. Try again.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Delete ${current.name}?` })).not.toBeInTheDocument());
    expect(screen.queryByText('Inventory?filter=groups')).not.toBeInTheDocument();
  });
});
