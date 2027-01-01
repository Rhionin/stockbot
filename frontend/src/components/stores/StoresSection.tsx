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

/** Household settings: add, rename, reorder and remove stores. */
export function StoresSection({ isOwner }: { isOwner?: boolean } = {}) {
  const owner = isOwner ?? ownerOfActiveHousehold();
  const [krogerAvailable, setKrogerAvailable] = useState(false);
  const [stores, setStores] = useState<HouseholdStore[] | null>(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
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
    void Promise.resolve().then(reload).catch((e: unknown) => setError(inlineFailure(e, 'Unable to load stores.') ?? ''));
  }, [reload]);

  useEffect(() => {
    listProviders().then(
      (providers) => setKrogerAvailable(providers.some((p) => p.id === 'kroger')),
      () => setKrogerAvailable(false),
    );
  }, []);

  const cartStore = stores?.find((st) => st.linkedProvider === 'kroger');
  const chooseCartStore = (id: string | null) => {
    void run('cart', () => setStoreKrogerLink(id, cartStore?.id ?? null), 'Unable to change your Kroger cart store.');
  };

  const run = async (key: string, action: () => Promise<unknown>, fallback: string) => {
    if (busyRef.current !== null) return;
    busyRef.current = key;
    setBusy(key);
    setError('');
    try {
      await action();
      await reload();
    } catch (e) {
      setError(inlineFailure(e, fallback) ?? '');
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };
  const pending = (key: string) => busy === key;
  const blocked = busy !== null;

  const add = () => {
    const name = newName.trim();
    if (name === '') return;
    void run('add', async () => { await createStore(name); setNewName(''); }, 'Unable to add that store.');
  };

  const move = (index: number, by: -1 | 1) => {
    if (stores === null) return;
    const ids = stores.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(index + by, 0, moved);
    void run(`${by === -1 ? 'up' : 'down'}:${moved}`, () => orderStores(ids), 'Unable to reorder stores.');
  };

  const saveRename = () => {
    if (editing === null) return;
    const { id, name } = editing;
    void run(`rename:${id}`, async () => { await renameStore(id, name); setEditing(null); }, 'Unable to rename that store.');
  };

  const askRemove = (store: HouseholdStore) => {
    setError('');
    const isLatest = beginPreview();
    void storeRemovalPreview(store.id).then(
      (preview) => { if (isLatest()) setRemoving({ store, preview }); },
      (e: unknown) => { if (isLatest()) setError(inlineFailure(e, 'Unable to check that store.') ?? ''); },
    );
  };

  const confirmRemove = () => {
    if (removing === null) return;
    const { id } = removing.store;
    void run(`remove:${id}`, async () => { await deleteStore(id); setRemoving(null); }, 'Unable to remove that store.');
  };

  return (
    <section id="stores" ref={section} aria-labelledby="stores-heading">
      <Title id="stores-heading" order={3} tabIndex={-1}>Stores</Title>
      <Text size="sm">Where you shop. Tag products and groups with the stores that carry them.</Text>
      {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
      <Stack gap="xs">
        {stores?.map((store, index) => (
          <Group key={store.id} justify="space-between" role="group" aria-label={store.name}>
            {editing?.id === store.id ? (
              <>
                <TextInput
                  label={`Name for ${store.name}`}
                  value={editing.name}
                  onChangeText={(name) => setEditing({ id: store.id, name })}
                />
                <Button size="xs" onPress={saveRename} loading={pending(`rename:${store.id}`)} disabled={blocked || editing.name.trim() === ''}>Save name</Button>
                <Button size="xs" variant="subtle" onPress={() => setEditing(null)}>Cancel</Button>
              </>
            ) : (
              <>
                <Text>{store.name}{store.linkedProvider ? ' (linked to your online cart)' : ''}</Text>
                <Group gap={6}>
                  <Button size="xs" variant="default" loading={pending(`up:${store.id}`)} disabled={blocked || index === 0} aria-label={`Move ${store.name} up`} onPress={() => move(index, -1)}>Move up</Button>
                  <Button size="xs" variant="default" loading={pending(`down:${store.id}`)} disabled={blocked || index === stores.length - 1} aria-label={`Move ${store.name} down`} onPress={() => move(index, 1)}>Move down</Button>
                  <Button size="xs" variant="default" disabled={blocked} aria-label={`Rename ${store.name}`} onPress={() => setEditing({ id: store.id, name: store.name })}>Rename</Button>
                  {!store.linkedProvider && (
                    <Button size="xs" variant="subtle" disabled={blocked} aria-label={`Remove ${store.name}`} onPress={() => askRemove(store)}>Remove</Button>
                  )}
                </Group>
              </>
            )}
          </Group>
        ))}
        {krogerAvailable && stores !== null && stores.length > 0 && (
          <CartStorePicker stores={stores} cartStoreId={cartStore?.id ?? null} owner={owner} disabled={blocked} onChoose={chooseCartStore} />
        )}
        {stores?.length === 0 && <Text size="sm">No stores yet.</Text>}
      </Stack>
      {removing !== null && (
        <Alert color="yellow" variant="light" role="status" aria-label={`Remove ${removing.store.name}`}>
          <Text>{`Remove ${removing.store.name}? ${removalSummary(removing.preview)} Its where-to-buy tags are deleted.`}</Text>
          <Group gap={6}>
            <Button size="xs" onPress={confirmRemove} loading={pending(`remove:${removing.store.id}`)} disabled={blocked}>Remove store</Button>
            <Button size="xs" variant="subtle" onPress={() => setRemoving(null)}>Keep it</Button>
          </Group>
        </Alert>
      )}
      <div>
        <Group align="flex-end" gap={6}>
          <TextInput label="Add a store" placeholder="Costco" value={newName} onChangeText={setNewName} />
          <Button onPress={add} loading={pending('add')} disabled={blocked || newName.trim() === ''}>Add store</Button>
        </Group>
      </div>
    </section>
  );
}
