import { useState } from 'react';
import { Button, Group, Modal, Select, Stack, TextInput } from '@stockbot/ui/primitives';
import { dollarsToCents } from './shoppingCopy';

export interface NoteSaleDialogProps {
  opened: boolean;
  onClose: () => void;
  brands: { value: string; label: string }[];
  /** Pre-selects the brand when opened from a row. */
  initialItemId?: string;
  onSave: (itemId: string, priceCents: number) => Promise<void>;
  onClear: (itemId: string) => Promise<void>;
}

export const NoteSaleDialog = ({ opened, onClose, brands, initialItemId = '', onSave, onClear }: NoteSaleDialogProps) => {
  const [itemId, setItemId] = useState(initialItemId);
  const [price, setPrice] = useState('');
  const cents = dollarsToCents(price);
  const priceError = price.trim() !== '' && cents === null ? 'Enter a price like $8.99.' : undefined;
  const close = () => {
    setPrice('');
    onClose();
  };
  return (
    <Modal opened={opened} onClose={close} title="Note a sale" size="md">
      <Stack gap="sm">
        <Select
          size="xs"
          label="Brand on sale"
          value={itemId === '' ? null : itemId}
          onChange={(value) => setItemId(value ?? '')}
          placeholder="Choose a brand"
          allowDeselect
          data={brands}
        />
        <TextInput
          size="xs"
          label="Sale price"
          placeholder="$8.99"
          value={price}
          onChangeText={setPrice}
          error={priceError}
        />
        <Group gap="xs">
          <Button
            size="xs"
            variant="light"
            disabled={itemId === '' || cents === null}
            onPress={() => {
              if (cents === null) return;
              void onSave(itemId, cents).then(close);
            }}
          >
            Note sale
          </Button>
          <Button
            size="xs"
            variant="default"
            disabled={itemId === ''}
            onPress={() => void onClear(itemId).then(close)}
          >
            Clear sale
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
};
