import { useRef, useState } from 'react';
import { Button, Group, Text, showToast } from '@stockbot/ui/primitives';
import { clearItemTarget, setItemTarget } from '../../api/client';
import type { RestockItem, RestockTarget } from '../../restock/types';
import { TargetEditor } from '../restock/TargetEditor';
import { showUndo } from '../restock/undo';

export interface SelectRestockActionsProps {
  productIds: string[];
  restockByProduct: Map<string, RestockItem>;
  productNames: Map<string, string>;
  onDone: () => void;
  onChanged: () => void;
}

const plural = (count: number) => (count === 1 ? '1 product' : `${count} products`);

const nameOf = (productId: string, props: SelectRestockActionsProps) =>
  props.restockByProduct.get(productId)?.name ?? props.productNames.get(productId) ?? 'A product';

export const SelectRestockActions = (props: SelectRestockActionsProps) => {
  const { productIds, restockByProduct, onDone } = props;
  const [editing, setEditing] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  const [busy, setBusy] = useState<'set' | 'zero' | null>(null);
  const running = useRef(false);

  const apply = async (target: RestockTarget, which: 'set' | 'zero') => {
    if (running.current) return;
    running.current = true;
    setBusy(which);
    try {
      await applyBatch(target);
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const applyBatch = async (target: RestockTarget) => {
    const done: RestockItem[] = [];
    const failed: string[] = [];
    for (const productId of productIds) {
      const item = restockByProduct.get(productId);
      if (!item) {
        failed.push(nameOf(productId, props));
        continue;
      }
      try {
        await setItemTarget(item.itemId, target);
        done.push(item);
      } catch {
        failed.push(item.name);
      }
    }
    setFailures(failed);
    if (done.length > 0) {
      showUndo({
        detail: `Restock target set for ${plural(done.length)}.`,
        onUndo: () => {
          void (async () => {
            const notRestored: string[] = [];
            for (const item of done) {
              try {
                if (item.level === 'item') await setItemTarget(item.itemId, item.target);
                else await clearItemTarget(item.itemId);
              } catch {
                notRestored.push(item.name);
              }
            }
            if (notRestored.length > 0) {
              showToast({ message: `Couldn't restore the old target for ${notRestored.join(', ')}.`, color: 'red' });
            }
            props.onChanged();
          })();
        },
      });
    }
    if (failed.length === 0) onDone();
    else if (done.length > 0) props.onChanged();
  };

  const count = productIds.length;
  return (
    <>
      <Group gap="xs" wrap="wrap">
        <Button variant="light" disabled={busy !== null} loading={busy === 'set'} onPress={() => setEditing(true)}>{`Set restock target for these ${count}`}</Button>
        <Button variant="light" disabled={busy !== null && busy !== 'zero'} loading={busy === 'zero'} onPress={() => void apply({ kind: 'months', value: 0 }, 'zero')}>{`Don't restock these ${count}`}</Button>
      </Group>
      {failures.length > 0 && (
        <Text size="sm" c="red">{`Couldn't set a target for ${failures.join(', ')}.`}</Text>
      )}
      <TargetEditor
        opened={editing}
        sessionId="bulk-restock-target"
        title={count === 1 ? 'Restock target for this product' : `Restock target for these ${count} products`}
        explain={<Text size="sm">This sets a restock target on each product, so they will no longer follow the household, category, or group default.</Text>}
        onClose={() => setEditing(false)}
        onSave={(target) => apply(target, 'set')}
      />
    </>
  );
};
