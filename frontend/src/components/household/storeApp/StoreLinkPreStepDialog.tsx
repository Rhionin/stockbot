import { Button, Group, Modal, Stack, Text } from '@stockbot/ui/primitives';
import { krogerAppCopy } from '@stockbot/shared/krogerAppCopy';

export interface StoreLinkPreStepDialogProps {
  opened: boolean;
  onClose: () => void;
  onContinue: () => void;
}

/** Pre-step before linking a store when no store app exists (UX §9A.8). */
export function StoreLinkPreStepDialog({ opened, onClose, onContinue }: StoreLinkPreStepDialogProps) {
  return (
    <Modal opened={opened} onClose={onClose} title={krogerAppCopy.rowTitle} size="sm" webHook="store-app-pre-step-modal">
      <Stack gap="md">
        <Text size="sm">{krogerAppCopy.linkNeed}</Text>
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onPress={onClose} style={touchTarget}>
            {krogerAppCopy.linkNotNow}
          </Button>
          <Button onPress={onContinue} style={touchTarget}>
            {krogerAppCopy.openSetup}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const touchTarget = { minHeight: 44 };
