import { useState } from 'react';
import { Alert, Button, Form, Group, Modal, Stack, Text, TextInput } from '@stockbot/ui/primitives';
import { WIPE_INVENTORY_CONFIRMATION, wipeInventory } from '../../api/client';
import { inlineFailure } from '@stockbot/shared/contract';

export interface WipeInventoryDialogProps {
  onWiped: () => void;
  phrase?: string;
}

export const WipeInventoryDialog = ({ onWiped, phrase = WIPE_INVENTORY_CONFIRMATION }: WipeInventoryDialogProps) => {
  const [opened, setOpened] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const close = () => {
    setConfirmation('');
    setError('');
    setOpened(false);
  };

  const handleSubmit = async () => {
    if (confirmation !== phrase) {
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await wipeInventory(confirmation);
      close();
      onWiped();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to wipe inventory.') ?? '');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Group justify="flex-end">
        <Button size="xs" variant="outline" color="red" onPress={() => setOpened(true)}>
          Wipe inventory
        </Button>
      </Group>
      <Modal
        opened={opened}
        onClose={close}
        title="Wipe inventory"
      >
        <Form onSubmit={() => void handleSubmit()}>
          <Stack gap="sm">
            <Text size="sm">
              This permanently removes every item in your inventory, including stocked
              units and shopping-list entries for those items. Saved products and barcode
              lookups are kept, so scanning still recognizes them.
            </Text>
            <Text size="sm">This cannot be undone.</Text>
            <TextInput
              label={`Type ${phrase} to confirm`}
              autoComplete="off"
              value={confirmation}
              onChangeText={setConfirmation}
            />
            {error !== '' && (
              <Alert color="red" py="xs">
                {error}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button size="xs" variant="default" onPress={close}>Cancel</Button>
              <Button
                size="xs"
                color="red"
                submit
                loading={submitting}
                disabled={confirmation !== phrase}
              >
                Confirm wipe
              </Button>
            </Group>
          </Stack>
        </Form>
      </Modal>
    </>
  );
};
