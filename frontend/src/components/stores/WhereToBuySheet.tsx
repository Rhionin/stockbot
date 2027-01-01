import { useEffect, useState } from 'react';
import { Alert, Drawer, Loader, Stack, Switch, Text } from '@stockbot/ui/primitives';
import { inlineFailure } from '@stockbot/shared/contract';
import type { HouseholdStore } from '@stockbot/shared/types';
import { getGroupStores, getProductStores, listStores, putGroupStores, putProductStores } from '../../api/client';

export interface WhereToBuySheetProps {
  opened: boolean;
  target: { kind: 'product' | 'group'; id: string; name: string };
  onClose: () => void;
  /** Called after a toggle is saved, so a list behind the sheet can refresh. */
  onSaved?: () => void;
}

/** One toggle per store: where this product or group can be bought. */
export function WhereToBuySheet({ opened, target, onClose, onSaved }: WhereToBuySheetProps) {
  const [stores, setStores] = useState<HouseholdStore[] | null>(null);
  const [tagged, setTagged] = useState<string[]>([]);
  const [fromGroup, setFromGroup] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!opened) return;
    let live = true;
    const tags = target.kind === 'product'
      ? getProductStores(target.id)
      : getGroupStores(target.id).then((r) => ({ storeIds: r.storeIds, groupStoreIds: [] as string[] }));
    void Promise.all([listStores(), tags]).then(
      ([list, t]) => {
        if (!live) return;
        setStores(list.stores);
        setTagged(t.storeIds);
        setFromGroup(t.groupStoreIds);
      },
      (e: unknown) => { if (live) setError(inlineFailure(e, 'Unable to load stores.') ?? ''); },
    );
    return () => { live = false; };
  }, [opened, target.kind, target.id]);

  const toggle = async (storeId: string, on: boolean) => {
    if (saving || stores === null) return;
    const wanted = on ? [...tagged, storeId] : tagged.filter((id) => id !== storeId);
    const ordered = stores.map((s) => s.id).filter((id) => wanted.includes(id));
    setSaving(true);
    setError('');
    try {
      const saved = target.kind === 'product'
        ? await putProductStores(target.id, ordered)
        : await putGroupStores(target.id, ordered);
      setTagged(saved.storeIds);
      onSaved?.();
    } catch (e) {
      setError(inlineFailure(e, 'Unable to save where to buy.') ?? '');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={`Where to buy ${target.name}`}
      webHook="bin-page shelf-sheet inventory-child-overlay"
      bodyWebHook="shelf-sheet-body"
    >
      <Stack gap="sm">
        {error !== '' && <Alert color="red" variant="light" role="alert">{error}</Alert>}
        {stores === null && error === '' && <Loader aria-label="Loading stores" />}
        {stores !== null && stores.length === 0 && (
          <Text size="sm">Add a store in household settings first.</Text>
        )}
        {stores?.map((store) => {
          const viaGroup = fromGroup.includes(store.id);
          return (
            <Switch
              key={store.id}
              label={viaGroup ? `${store.name} (from its group)` : store.name}
              checked={tagged.includes(store.id) || viaGroup}
              disabled={saving || viaGroup}
              onChange={(on) => void toggle(store.id, on)}
            />
          );
        })}
      </Stack>
    </Drawer>
  );
}
