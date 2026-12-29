import { Button, TextInput } from '@stockbot/ui/primitives';
import {
  saveAndAddLabel,
  saveAndMarkUsedLabel,
  UNKNOWN_NAME_HINT,
  UNKNOWN_SCAN_HEADING,
} from '@stockbot/shared/contract';

export interface UnknownScanRowProps {
  entryId: string;
  stockOut: boolean;
  units: number;
  name: string;
  busy: boolean;
  removing: boolean;
  onNameChange: (text: string) => void;
  onSave: () => void;
  onRemove: () => void;
}

/** Name an unknown barcode and move on: one field, one button, Remove. */
export const UnknownScanRow = ({
  entryId,
  stockOut,
  units,
  name,
  busy,
  removing,
  onNameChange,
  onSave,
  onRemove,
}: UnknownScanRowProps) => {
  const blank = name.trim() === '';
  return (
    <div className="scan-unknown" role="region" aria-labelledby={`unknown-${entryId}`}>
      <p id={`unknown-${entryId}`} className="scan-unknown-title">{UNKNOWN_SCAN_HEADING}</p>
      <TextInput
        label="Product name"
        placeholder={UNKNOWN_NAME_HINT}
        value={name}
        disabled={busy}
        enterKeyHint="done"
        onChangeText={onNameChange}
        onKeyDown={(key, preventDefault) => {
          if (key !== 'Enter') return;
          preventDefault();
          if (!blank && !busy) onSave();
        }}
      />
      <div className="scan-unknown-actions">
        <Button fullWidth disabled={blank} loading={busy} onPress={onSave}>
          {stockOut ? saveAndMarkUsedLabel(units) : saveAndAddLabel(units)}
        </Button>
        <Button variant="light" color="red" loading={removing} onPress={onRemove}>
          Remove
        </Button>
      </div>
    </div>
  );
};
