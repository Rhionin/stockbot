import { Alert, Button, Group, Modal, Stack, Text } from '@stockbot/ui/primitives';
import { View } from 'react-native';
import { useTheme } from '@stockbot/ui/theme';
import type { RestockPreview } from '../../restock/types';
import './restock.css';

export function StopDialog({
  preview,
  opened,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  preview: RestockPreview | null;
  opened: boolean;
  busy?: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const theme = useTheme();
  return (
    <Modal opened={opened} onClose={onClose} title={preview?.title ?? ''} size="lg">
      {preview && (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">{preview.body}</Text>
          {preview.stop.length > 0 && (
            <View>
              <Text fw={700} size="sm" c="dimmed">{`Will stop restocking · ${preview.stop.length}`}</Text>
              {preview.stop.map((line) => (
                <Group key={line.itemId} justify="space-between" wrap="nowrap" style={stopLine}>
                  <Text size="sm" fw={600}>{line.name}</Text>
                  <Text size="sm" c="dimmed">{line.before} → <Text span fw={700} webHook="restock-stop-after" style={{ color: theme.color('--stock-color-text') }}>{line.after}</Text></Text>
                </Group>
              ))}
            </View>
          )}
          {preview.keep.length > 0 && (
            <View>
              <Text fw={700} size="sm" c="dimmed">{`Won't change · ${preview.keep.length}`}</Text>
              {preview.keep.map((line) => (
                <Group key={line.itemId} justify="space-between" wrap="nowrap" style={stopLine} align="flex-start">
                  <View>
                    <Text size="sm" fw={600}>{line.name}</Text>
                    {line.reason && <Text size="xs" c="dimmed">{line.reason}</Text>}
                  </View>
                  <Text size="sm" fw={700}>{line.after}</Text>
                </Group>
              ))}
            </View>
          )}
          {error && <Alert color="red">{error}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onPress={onClose}>Cancel</Button>
            <Button loading={busy} onPress={onConfirm}>{preview.confirm}</Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

const stopLine = { paddingVertical: 6 };
