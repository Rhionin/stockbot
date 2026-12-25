import { useState } from 'react';
import { Alert, Button, Group, Text } from '@stockbot/ui/primitives';
import { completeOnboarding } from '../../api/client';
import { inlineFailure } from '@stockbot/shared/contract';

export interface OpeningBannerProps {
  onComplete: () => void;
}

export const OpeningBanner = ({ onComplete }: OpeningBannerProps) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const complete = async () => {
    setSaving(true);
    setError('');
    try {
      await completeOnboarding();
      onComplete();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to finish the opening scan.') ?? '');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Alert color="blue" title="Opening inventory">
      <Text size="sm">
        Scan what you already have. Stockbot counts it as your starting stock, not as something you used.
      </Text>
      {error !== '' && <Text size="sm" c="red" mt="xs">{error}</Text>}
      <Group mt="sm">
        <Button size="xs" loading={saving} onPress={() => void complete()}>
          This scan is complete
        </Button>
      </Group>
    </Alert>
  );
};
