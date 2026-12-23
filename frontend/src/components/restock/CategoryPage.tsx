import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useListView } from '../inventory/listViewContext';
import { ProductLink } from '../inventory/ProductLink';
import { usePaneSequence } from '../inventory/paneContext';
import {
  ActionIcon, Alert, Anchor, Button, Group, Loader, Menu, MenuDivider, MenuItem, Modal, Stack, Text, TextInput, Title,
} from '@stockbot/ui/primitives';
import {
  deleteCategory, getRestock, mergeCategory, previewCategoryTarget, renameCategory, setCategoryTarget,
} from '../../api/client';
import type { CategorySummary, RestockItem, RestockPreview, RestockTarget } from '../../restock/types';
import { restockCopy } from '../../restock/copy';
import { StopDialog } from './StopDialog';
import { TargetEditor } from './TargetEditor';
import { inlineFailure } from '@stockbot/shared/contract';
import '../history/history.css';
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

export function CategoryPage() {
  const listView = useListView();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [category, setCategory] = useState<CategorySummary | null>(null);
  const [items, setItems] = useState<RestockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(false);
  const [preview, setPreview] = useState<RestockPreview | null>(null);
  const [pending, setPending] = useState<RestockTarget | null>(null);
  const [rename, setRename] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [others, setOthers] = useState<CategorySummary[]>([]);
  usePaneSequence(items.map((item) => ({ itemId: item.itemId, name: item.name })), items.map((item) => item.itemId), !loading);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const snap = await getRestock();
      const found = snap?.categories.find((row) => row.id === id) ?? null;
      setCategory(found);
      setOthers((snap?.categories ?? []).filter((row) => row.id !== id));
      setItems((snap?.items ?? []).filter((item) => item.categories.some((member) => member.id === id)));
      if (!found) setError("That category isn't in the household.");
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to load the category.') ?? '');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener('stockbot:item-changed', refresh);
    return () => window.removeEventListener('stockbot:item-changed', refresh);
  }, [load]);

  const apply = async (target: RestockTarget) => {
    if (target.value === 0) {
      const next = await previewCategoryTarget(id, target);
      setPending(target);
      setPreview(next);
      return;
    }
    await setCategoryTarget(id, target);
    await load();
  };

  const confirm = async () => {
    if (!pending) return;
    await setCategoryTarget(id, pending);
    setPreview(null);
    setPending(null);
    await load();
  };

  if (loading) return <Loader aria-label="Loading category" />;

  const setLabel = category?.target ? 'Change' : `Set for ${category?.name ?? 'category'}`;

  return (
    <Stack gap="sm" webHook="shelf-page">
      <Anchor to={listView.rememberedUrl('/inventory?filter=categories')} webHook="history-back">Inventory</Anchor>
      {error !== '' && <Alert color="red">{error}</Alert>}
      {category && (
        <>
          <Group justify="space-between" align="flex-start">
            <div>
              <Title order={1} size="h3">{category.name}</Title>
              <Text c="dimmed" size="sm">{`Household category · ${category.items} items`}</Text>
            </div>
            <Menu
              position="bottom-end"
              target={(props) => <ActionIcon {...props} variant="subtle" aria-label={`Actions for ${category.name}`}><Kebab /></ActionIcon>}
            >
              <MenuItem onPress={() => setEditor(true)}>Restock target…</MenuItem>
              <MenuItem onPress={() => void apply({ kind: 'months', value: 0 })}>
                Don't restock…
                <Text size="xs" c="dimmed" block>{restockCopy.previewHint(category.items)}</Text>
              </MenuItem>
              <MenuDivider />
              <MenuItem onPress={() => { setRename(category.name); setRenaming(true); }}>Rename</MenuItem>
              <MenuItem onPress={() => setMergeOpen(true)}>Merge into…</MenuItem>
              <MenuItem color="red" onPress={() => {
                if (window.confirm(`Delete ${category.name}? Items stay in inventory.`)) {
                  void deleteCategory(id).then(() => navigate('/inventory?filter=categories'));
                }
              }}
              >
                Delete category…
              </MenuItem>
            </Menu>
          </Group>
          <div className="restock-target">
            <div className="restock-kicker">Restock target</div>
            <div className="restock-value">
              {category.valueLabel}
              {category.target?.kind === 'months' && (category.target.value ?? 0) > 0 && <span className="restock-unit"> of supply</span>}
            </div>
            <div className="restock-source">
              <span className={category.target ? 'restock-dot is-solid' : 'restock-dot'} />
              <b>{category.sourceLabel}</b>
            </div>
            <div className="restock-actions">
              <Button size="xs" variant="light" onPress={() => setEditor(true)}>{setLabel}</Button>
            </div>
          </div>
          <Text size="sm" c="dimmed">Items get this target unless they, or their group, set their own.</Text>
          {items.length === 0 && <Text c="dimmed">No items in this category yet.</Text>}
          <div className="shelf-list">
            {items.map((item) => (
              <article key={item.itemId} className="shelf-row">
                <div className="shelf-head">
                  <div className="shelf-copy">
                    <h2 className="shelf-name"><ProductLink itemId={item.itemId}>{item.name}</ProductLink></h2>
                    <p className="shelf-note">{item.rowSource}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <TargetEditor
            opened={editor}
            title={`Restock target for ${category.name}`}
            initial={category.target}
            onClose={() => setEditor(false)}
            onSave={apply}
          />
          <StopDialog
            opened={preview !== null}
            preview={preview}
            onClose={() => { setPreview(null); setPending(null); }}
            onConfirm={() => void confirm()}
          />
          <Modal opened={renaming} onClose={() => setRenaming(false)} title="Rename">
            <Stack>
              <TextInput label="Name" value={rename} onChangeText={setRename} />
              <Button onPress={() => void renameCategory(id, rename).then(() => { setRenaming(false); void load(); })}>Save</Button>
            </Stack>
          </Modal>
          <Modal opened={mergeOpen} onClose={() => setMergeOpen(false)} title="Merge into">
            <Stack>
              {others.map((other) => (
                <Button key={other.id} variant="default" onPress={() => void mergeCategory(id, other.id).then(() => navigate(`/inventory/categories/${other.id}`))}>
                  {other.name}
                </Button>
              ))}
            </Stack>
          </Modal>
        </>
      )}
    </Stack>
  );
}
