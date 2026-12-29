import { useCallback } from 'react';
import { useResource } from '../../utils/useResource';
import { Alert, Loader, Radio, RadioGroup, Stack, Text } from '@stockbot/ui/primitives';
import { listItemInstances } from '../../api/client';
import type { ItemInstanceWithStatus } from '@stockbot/shared/types';
import { formatExpiryDate, sortInstancesUseOldestFirst } from './queueUtils';
import { inlineFailure } from '@stockbot/shared/contract';

export interface StockOutInstanceSelectorProps {
  itemId: string;
  value: string;
  onChange: (instanceId: string) => void;
  reloadKey?: number;
}

const formatInstanceLabel = (instance: ItemInstanceWithStatus): string =>
  instance.expiresAt === null
    ? 'No expiration date'
    : `Expires ${formatExpiryDate(instance.expiresAt)}`;

export const StockOutInstanceSelector = ({
  itemId,
  value,
  onChange,
  reloadKey = 0,
}: StockOutInstanceSelectorProps) => {
  // A later reload replaces a unit the household already took out.
  const load = useCallback(
    () => listItemInstances(itemId).then(sortInstancesUseOldestFirst),
    [itemId],
  );
  const { data, error: requestError, loading } = useResource(load, reloadKey);
  const instances: ItemInstanceWithStatus[] = data ?? [];
  const error = requestError === undefined
    ? ''
    : inlineFailure(requestError, 'Unable to load packages.') ?? '';

  if (loading) return <Loader size="sm" aria-label="Loading packages" />;
  if (error !== '') return <Alert color="red">{error}</Alert>;
  if (instances.length === 0) return <Text c="dimmed">No packages available.</Text>;

  return (
    <RadioGroup
      label="Package to remove"
      description="Packages are ordered by earliest expiration date."
      value={value}
      onChange={onChange}
    >
      <Stack gap="xs" mt="xs">
        <Radio value="" label="Use oldest available automatically" />
        {instances.map((instance) => (
          <Radio key={instance.id} value={instance.id} label={formatInstanceLabel(instance)} />
        ))}
      </Stack>
    </RadioGroup>
  );
};
