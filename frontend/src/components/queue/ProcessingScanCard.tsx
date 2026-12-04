import { Card, Group, Loader, Stack, Text, Title } from '@stockbot/ui/primitives';
import type { ProcessingNotice } from '@stockbot/shared/types';

export interface ProcessingScanCardProps {
  notice: ProcessingNotice;
  justCaptured?: boolean;
}

// The list placement and capture flash stay in index.css on the data-ui hook.
export const ProcessingScanCard = ({ notice, justCaptured = false }: ProcessingScanCardProps) => (
  <Card
    role="article"
    withBorder
    padding="xs"
    radius="md"
    aria-busy
    webHook={justCaptured ? 'processing-scan-card processing-scan-card--just-captured' : 'processing-scan-card'}
    aria-label={`Scan ${notice.barcode} processing`}
  >
    <Group gap="xs" wrap="nowrap" align="center">
      <Loader size="xs" />
      <Stack gap={0}>
        <Title order={3} size="sm" fz={14.72} lh={1.25} mb={0}>Looking up product</Title>
        <Text size="xs" c="dimmed">Barcode: {notice.barcode}</Text>
        <Text size="xs">Checking the open food database…</Text>
      </Stack>
    </Group>
  </Card>
);
