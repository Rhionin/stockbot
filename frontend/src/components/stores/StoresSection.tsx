import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Group, Radio, RadioGroup, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { inlineFailure } from '@stockbot/shared/contract';
import type { HouseholdStore } from '@stockbot/shared/types';
import {
  createStore,
  deleteStore,
  currentAuthSession,
  listProviders,
  listStores,
  setStoreKrogerLink,
  orderStores,
  renameStore,
  storeRemovalPreview,
  type StoreRemovalPreview,
} from '../../api/client';
import { useLatestRequest } from '../../utils/useLatestRequest';

const NO_CART_STORE = '__none__';

function removalSummary(p: StoreRemovalPreview): string {
  const parts: string[] = [];
  if (p.openLines > 0) parts.push(`${p.openLines} open list ${p.openLines === 1 ? 'line' : 'lines'} will move to your next store`);
  if (p.checkedItems > 0) parts.push(`${p.checkedItems} ${p.checkedItems === 1 ? 'item' : 'items'} checked here will be forgotten`);
  if (p.isDefault) parts.push('it is your default store');
  return parts.length === 0 ? 'Nothing on your list depends on it.' : `${parts.join('; ')}.`;
}

function ownerOfActiveHousehold(): boolean {
  const session = currentAuthSession();
  const id = session?.activeHouseholdId;
  if (id === null || id === undefined || id === '') return false;
  return session?.memberships.find((m) => m.householdId === id)?.role === 'owner';
}

function CartStorePicker({ stores, cartStoreId, owner, disabled, onChoose }: {
  stores: HouseholdStore[];
  cartStoreId: string | null;
  owner: boolean;
  disabled: boolean;
  onChoose: (id: string | null) => void;
}) {
  return (
    <RadioGroup
      label="Your Kroger cart store"
      description="The store whose name shows on Send, and whose cart your list goes to."
      value={cartStoreId ?? NO_CART_STORE}
      onChange={(id) => onChoose(id === NO_CART_STORE ? null : id)}
    >
      <Stack gap={4}>
        {stores.map((st) => <Radio key={st.id} value={st.id} label={st.name} disabled={!owner || disabled} />)}
        <Radio value={NO_CART_STORE} label="None" disabled={!owner || disabled} />
      </Stack>
      {!owner && <Text size="sm" c="dimmed">Only a household owner can change this.</Text>}
    </RadioGroup>
  );
}

type Editing = { id: string; name: string };

function Failure({ message }: { message: string | null }) {
  return message === null ? null : <Alert color="red" variant="light" role="alert">{message}</Alert>;
}

interface StoreRowProps {
  store: HouseholdStore;
  first: boolean;
  last: boolean;
  editing: Editing | null;
  busy: string | null;
  failure: string | null;
  onEdit: (editing: Editing | null) => void;
  onSaveName: () => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}

// One store with its controls, and the error from the last change made from this row under them.
function StoreRow({ store, first, last, editing, busy, failure, onEdit, onSaveName, onMove, onRemove }: StoreRowProps) {
  const blocked = busy !== null;
  return (
    <Stack gap={4}>
      <Group justify="space-between" role="group" aria-label={store.name}>
        {editing?.id === store.id ? (
          <>
            <TextInput
              label={`Name for ${store.name}`}
              value={editing.name}
              onChangeText={(name) => onEdit({ id: store.id, name })}
            />
            <Button size="xs" onPress={onSaveName} loading={busy === `rename:${store.id}`} disabled={blocked || editing.name.trim() === ''}>Save name</Button>
            <Button size="xs" variant="subtle" onPress={() => onEdit(null)}>Cancel</Button>
          </>
        ) : (
          <>
            <Text>{store.name}{store.linkedProvider ? ' (linked to your online cart)' : ''}</Text>
            <Group gap={6}>
              <Button size="xs" variant="default" loading={busy === `up:${store.id}`} disabled={blocked || first} aria-label={`Move ${store.name} up`} onPress={() => onMove(-1)}>Move up</Button>
              <Button size="xs" variant="default" loading={busy === `down:${store.id}`} disabled={blocked || last} aria-label={`Move ${store.name} down`} onPress={() => onMove(1)}>Move down</Button>
              <Button size="xs" variant="default" disabled={blocked} aria-label={`Rename ${store.name}`} onPress={() => onEdit({ id: store.id, name: store.name })}>Rename</Button>
              {!store.linkedProvider && (
                <Button size="xs" variant="subtle" disabled={blocked} aria-label={`Remove ${store.name}`} onPress={onRemove}>Remove</Button>
              )}
            </Group>
          </>
        )}
      </Group>
      <Failure message={failure} />
    </Stack>
  );
}

/** Household settings: add, rename, reorder and remove stores. */
export function StoresSection({ isOwner }: { isOwner?: boolean } = {}) {
  const owner = isOwner ?? ownerOfActiveHousehold();
  const [krogerAvailable, setKrogerAvailable] = useState(false);
  const [stores, setStores] = useState<HouseholdStore[] | null>(null);
  // Each error shows beside the control that caused it: `at` is 'list', 'add', 'cart',
  // 'remove' (the confirmation) or `row:<storeId>`.
  const [error, setError] = useState<{ at: string; message: string } | null>(null);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<{ store: HouseholdStore; preview: StoreRemovalPreview } | null>(null);
  // The one Stores change in flight, named by the control that started it. The ref turns a
  // second tap away before the re-render disables the controls.
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);

  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.location.hash !== '#stores' || section.current === null) return;
    section.current.scrollIntoView();
    section.current.querySelector<HTMLElement>('#stores-heading')?.focus();
  }, []);

  const fail = (at: string, e: unknown, fallback: string) => {
    const message = inlineFailure(e, fallback);
    setError(message === null || message === '' ? null : { at, message });
  };
  const failureAt = (at: string) => (error?.at === at ? error.message : null);

  const beginList = useLatestRequest();
  const beginPreview = useLatestRequest();
  const reload = useCallback(async () => {
    const isLatest = beginList();
    try {
      const r = await listStores();
      if (isLatest()) setStores(r.stores);
    } catch (e) {
      if (isLatest()) throw e;
    }
  }, [beginList]);
  useEffect(() => {
    void Promise.resolve().then(reload).catch((e: unknown) => {
      const message = inlineFailure(e, 'Unable to load stores.');
      if (message !== null && message !== '') setError({ at: 'list', message });
    });
  }, [reload]);

  useEffect(() => {
    listProviders().then(
      (providers) => setKrogerAvailable(providers.some((p) => p.id === 'kroger')),
      () => setKrogerAvailable(false),
    );
  }, []);

  const cartStore = stores?.find((st) => st.linkedProvider === 'kroger');
  const chooseCartStore = (id: string | null) => {
    void run('cart', 'cart', () => setStoreKrogerLink(id, cartStore?.id ?? null), 'Unable to change your Kroger cart store.');
  };

  const run = async (key: string, at: string, action: () => Promise<unknown>, fallback: string) => {
    if (busyRef.current !== null) return;
    busyRef.current = key;
    setBusy(key);
    setError(null);
    try {
      await action();
      await reload();
    } catch (e) {
      fail(at, e, fallback);
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };
  const blocked = busy !== null;

  const add = () => {
    const name = newName.trim();
    if (name === '') return;
    void run('add', 'add', async () => { await createStore(name); setNewName(''); }, 'Unable to add that store.');
  };

  const move = (index: number, by: -1 | 1) => {
    if (stores === null) return;
    const ids = stores.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(index + by, 0, moved);
    void run(`${by === -1 ? 'up' : 'down'}:${moved}`, `row:${moved}`, () => orderStores(ids), 'Unable to reorder stores.');
  };

  const saveRename = () => {
    if (editing === null) return;
    const { id, name } = editing;
    void run(`rename:${id}`, `row:${id}`, async () => { await renameStore(id, name); setEditing(null); }, 'Unable to rename that store.');
  };

  const askRemove = (store: HouseholdStore) => {
    setError(null);
    const isLatest = beginPreview();
    void storeRemovalPreview(store.id).then(
      (preview) => { if (isLatest()) setRemoving({ store, preview }); },
      (e: unknown) => { if (isLatest()) fail(`row:${store.id}`, e, 'Unable to check that store.'); },
    );
  };

  const confirmRemove = () => {
    if (removing === null) return;
    const { id } = removing.store;
    void run(`remove:${id}`, 'remove', async () => { await deleteStore(id); setRemoving(null); }, 'Unable to remove that store.');
  };

  return (
    <section id="stores" ref={section} aria-labelledby="stores-heading">
      <Title id="stores-heading" order={3} tabIndex={-1}>Stores</Title>
      <Text size="sm">Where you shop. Tag products and groups with the stores that carry them.</Text>
      <Failure message={failureAt('list')} />
      <Stack gap="xs">
        {stores?.map((store, index) => (
          <StoreRow
            key={store.id}
            store={store}
            first={index === 0}
            last={index === stores.length - 1}
            editing={editing}
            busy={busy}
            failure={failureAt(`row:${store.id}`)}
            onEdit={setEditing}
            onSaveName={saveRename}
            onMove={(by) => move(index, by)}
            onRemove={() => askRemove(store)}
          />
        ))}
        {krogerAvailable && stores !== null && stores.length > 0 && (
          <CartStorePicker stores={stores} cartStoreId={cartStore?.id ?? null} owner={owner} disabled={blocked} onChoose={chooseCartStore} />
        )}
        <Failure message={failureAt('cart')} />
        {stores?.length === 0 && <Text size="sm">No stores yet.</Text>}
      </Stack>
      {removing !== null && (
        <Alert color="yellow" variant="light" role="status" aria-label={`Remove ${removing.store.name}`}>
          <Text>{`Remove ${removing.store.name}? ${removalSummary(removing.preview)} Its where-to-buy tags are deleted.`}</Text>
          <Group gap={6}>
            <Button size="xs" onPress={confirmRemove} loading={busy === `remove:${removing.store.id}`} disabled={blocked}>Remove store</Button>
            <Button size="xs" variant="subtle" onPress={() => setRemoving(null)}>Keep it</Button>
          </Group>
          <Failure message={failureAt('remove')} />
        </Alert>
      )}
      <Stack gap={4}>
        <Group align="flex-end" gap={6}>
          <TextInput label="Add a store" placeholder="Costco" value={newName} onChangeText={setNewName} />
          <Button onPress={add} loading={busy === 'add'} disabled={blocked || newName.trim() === ''}>Add store</Button>
        </Group>
        <Failure message={failureAt('add')} />
      </Stack>
    </section>
  );
}
