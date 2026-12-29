import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ActionIcon, Alert, Button, Group, Menu, MenuItem, Modal, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives';
import { actionFailure } from './actionError';
import { createCategory, deleteCategory, getRestock, setHouseholdTarget } from '../../api/client';
import type { RestockSnapshot, RestockTarget } from '../../restock/types';
import { restockCopy } from '../../restock/copy';
import { categoryMeta } from './categoryOrder';
import { TargetEditor } from './TargetEditor';
import './restock.css';

function Kebab() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="3.1" r="1.35" fill="currentColor" />
      <circle cx="8" cy="8" r="1.35" fill="currentColor" />
      <circle cx="8" cy="12.9" r="1.35" fill="currentColor" />
    </svg>
  );
}

export function RestockSettings() {
  const [snap, setSnap] = useState<RestockSnapshot | null>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const [deleteError, setDeleteError] = useState('');

  const load = useCallback(async () => {
    try {
      setSnap(await getRestock());
      setLoadFailed(false);
    } catch {
      setSnap(null);
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const create = async () => {
    setCreateBusy(true);
    setCreateError('');
    try {
      await createCategory(name);
      setCreating(false);
      await load();
    } catch (requestError) {
      setCreateError(actionFailure(requestError, "Couldn't create the category. Try again."));
    } finally {
      setCreateBusy(false);
    }
  };

  const remove = async (categoryId: string) => {
    setDeleteError('');
    try {
      await deleteCategory(categoryId);
      await load();
    } catch (requestError) {
      setDeleteError(actionFailure(requestError, "Couldn't delete the category, so it's still here. Try again."));
    }
  };

  if (!snap && loadFailed) {
    return (
      <div className="restock-settings">
        <Alert color="red">Couldn't load restock settings.</Alert>
        <Button size="xs" variant="light" mt="xs" onPress={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (!snap) return null;

  const shown = more ? snap.categories : snap.categories.slice(0, 6);
  const saveHousehold = async (target: RestockTarget) => {
    setSnap(await setHouseholdTarget(target));
  };

  return (
    <div className="restock-settings">
      <Title order={2} size="h4">{restockCopy.section}</Title>
      <Text size="sm" c="dimmed">{restockCopy.sectionBody}</Text>
      <div className="restock-order">
        <span>Item</span>›<span>Group</span>›<span>Category</span>›<span className="is-here">Household default</span>
      </div>
      <Group align="flex-end" mt="sm" wrap="wrap">
        <div>
          <Text fw={600} size="sm">Household default</Text>
          <Text size="sm">{snap.householdLabel}</Text>
          <Text size="xs" c="dimmed">{restockCopy.applies(snap.appliesTo, snap.itemCount)}</Text>
        </div>
        <Button size="xs" variant="light" onPress={() => setOpen(true)}>Change</Button>
      </Group>
      <Group justify="space-between" mt="lg">
        <Title order={2} size="h4">Categories</Title>
        <Button size="xs" variant="subtle" onPress={() => { setName(''); setCreateError(''); setCreating(true); }}>+ New category</Button>
      </Group>
      <Text size="sm" c="dimmed">Shared by everyone in the household.</Text>
      {deleteError !== '' && <Alert color="red">{deleteError}</Alert>}
      {snap.suggestionCount > 0 && (
        <div className="restock-suggest">
          <Text size="sm" style={{ flex: 1 }}><b>{restockCopy.suggestions(snap.suggestionCount)}</b></Text>
          <Button size="xs" to="/settings/categories">Review</Button>
        </div>
      )}
      {shown.map((category) => (
        <div className="restock-row" key={category.id}>
          <div className="name">
            <b><Link to={`/inventory/categories/${category.id}`}>{category.name}</Link></b>
            <span>
              {categoryMeta(category, (count) => `${count} have their own target`)}
            </span>
          </div>
          <div className="value">
            {category.valueLabel}
            <span>{category.sourceLabel}</span>
          </div>
          <Menu
            position="bottom-end"
            target={(props) => <ActionIcon {...props} variant="subtle" aria-label={`Actions for ${category.name}`}><Kebab /></ActionIcon>}
          >
            <MenuItem to={`/inventory/categories/${category.id}`}>Restock target…</MenuItem>
            <MenuItem color="red" onPress={() => {
              if (window.confirm(`Delete ${category.name}? Items stay in inventory.`)) {
                void remove(category.id);
              }
            }}
            >
              Delete category…
            </MenuItem>
          </Menu>
        </div>
      ))}
      {snap.categories.length > 6 && (
        <Button variant="subtle" size="xs" mt="xs" style={{ alignSelf: 'flex-start' }} onPress={() => setMore((current) => !current)}>
          {more ? 'Show fewer' : `Show ${snap.categories.length - 6} more`}
        </Button>
      )}
      <TargetEditor opened={open} title="Household default" initial={snap.household} onClose={() => setOpen(false)} onSave={saveHousehold} />
      <Modal opened={creating} onClose={() => setCreating(false)} title="New category">
        <Stack>
          <TextInput label="Name" value={name} onChangeText={setName} />
          {createError !== '' && <Alert color="red">{createError}</Alert>}
          <Button loading={createBusy} onPress={() => void create()}>Create</Button>
        </Stack>
      </Modal>
    </div>
  );
}
