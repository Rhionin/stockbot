import { Stack, Switch, Text } from '@stockbot/ui/primitives';

export interface NoBarcodeToggleProps {
  checked: boolean;
  onChange: (on: boolean) => void;
}

export const NoBarcodeToggle = ({ checked, onChange }: NoBarcodeToggleProps) => (
  <Stack gap="xs">
    <Switch label="Doesn't have a barcode" checked={checked} onChange={onChange} />
    {checked && (
      <Text size="xs" c="dimmed">
        Send skips this item, and it is not flagged for a missing barcode.
      </Text>
    )}
  </Stack>
);
