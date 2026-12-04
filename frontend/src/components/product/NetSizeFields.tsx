import { Select, Stack, TextInput } from '@stockbot/ui/primitives';
import { sizeUnits, type NetSizeDraft } from './netSize';

export interface NetSizeFieldsProps {
  draft: NetSizeDraft;
  onChange: (draft: NetSizeDraft) => void;
}

export const NetSizeFields = ({ draft, onChange }: NetSizeFieldsProps) => (
  <Stack gap="xs">
    <TextInput
      size="xs"
      label="Size"
      inputMode="decimal"
      value={draft.amount}
      onChangeText={(amount) => onChange({ ...draft, amount })}
    />
    <Select
      size="xs"
      label="Unit"
      data={sizeUnits}
      value={draft.unit === '' ? null : draft.unit}
      onChange={(value) => onChange({ ...draft, unit: value ?? '' })}
    />
    <TextInput
      size="xs"
      label="Package"
      description="The word on the shelf, such as can or jar."
      value={draft.packageWord}
      onChangeText={(packageWord) => onChange({ ...draft, packageWord })}
    />
    <TextInput
      size="xs"
      label="Pack count"
      inputMode="numeric"
      description="How many individual units one scan of this barcode adds. Leave blank if you don't know yet."
      value={draft.packCount}
      onChangeText={(packCount) => onChange({ ...draft, packCount })}
    />
  </Stack>
);
