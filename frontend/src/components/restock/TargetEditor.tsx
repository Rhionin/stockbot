import { useEffect, useState, type ReactNode } from 'react';
import { Button, Drawer, Group, Modal, NumberInput, SegmentedControl, Stack } from '@stockbot/ui/primitives';
import type { RestockTarget } from '../../restock/types';
import { ApiError } from '../../api/client';
import { inlineFailure, OFFLINE_SENTENCE, UnreachableError } from '@stockbot/shared/contract';

function TargetEditorForm({
  initial,
  onClose,
  onSave,
}: {
  initial?: RestockTarget;
  onClose: () => void;
  onSave: (target: RestockTarget) => Promise<void>;
}) {
  const [kind, setKind] = useState<'months' | 'amount'>(initial?.kind ?? 'months');
  const [value, setValue] = useState<number | string>(initial?.value ?? 3);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const next = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(next) || next < 0 || next > (kind === 'months' ? 12 : 999) || (kind === 'months' && !Number.isInteger(next))) {
      setError(kind === 'months' ? 'Enter a whole number from 0 to 12.' : 'Enter an amount from 0 to 999.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({ kind, value: next });
      onClose();
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.code === 'in_group') {
        throw requestError;
      }
      const message = inlineFailure(requestError, 'Unable to save the target.');
      setError(message ?? (requestError instanceof UnreachableError ? OFFLINE_SENTENCE : ''));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="sm">
      <SegmentedControl
        touch
        fullWidth
        value={kind}
        onChange={(next) => {
          if (next === 'months' || next === 'amount') setKind(next);
        }}
        data={[
          { value: 'months', label: 'Months of supply' },
          { value: 'amount', label: 'Fixed amount' },
        ]}
      />
      <NumberInput
        label={kind === 'months' ? 'Months' : 'Amount'}
        description="0 means don't restock."
        min={0}
        max={kind === 'months' ? 12 : 999}
        allowDecimal={kind === 'amount'}
        value={value}
        onChange={setValue}
      />
      {error !== '' && <span className="restock-quiet">{error}</span>}
      <Group justify="flex-end">
        <Button variant="default" onPress={onClose}>Cancel</Button>
        <Button loading={busy} onPress={() => void save()}>Save</Button>
      </Group>
    </Stack>
  );
}

/**
 * Remount key for one editing session. Product identity only.
 * Putting `initial` back in this key remounts the form when a poll updates
 * the saved target and wipes what the person has typed (#729).
 */
function targetEditorSessionKey(opened: boolean, identity: string): string {
  return opened ? identity : '';
}

export function TargetEditor({
  opened,
  title,
  initial,
  sessionId,
  explain,
  onClose,
  onSave,
}: {
  opened: boolean;
  title: string;
  initial?: RestockTarget;
  /** Where the current target comes from, shown above the form while editing. */
  explain?: ReactNode;
  /** Product (or category) identity. Defaults to the title when the title is already unique. */
  sessionId?: string;
  onClose: () => void;
  onSave: (target: RestockTarget) => Promise<void>;
}) {
  const [phone, setPhone] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 47.99em)').matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(max-width: 47.99em)');
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const form = opened ? (
    <>
      {explain}
      <TargetEditorForm
        key={targetEditorSessionKey(opened, sessionId ?? title)}
        initial={initial}
        onClose={onClose}
        onSave={onSave}
      />
    </>
  ) : null;

  if (phone) {
    return (
      <Drawer
        opened={opened}
        onClose={onClose}
        title={title}
        webHook="inventory-child-overlay restock-target-editor"
        bodyWebHook="restock-target-editor-body"
      >
        {form}
      </Drawer>
    );
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={title}
      webHook="inventory-child-overlay restock-target-editor"
    >
      {form}
    </Modal>
  );
}