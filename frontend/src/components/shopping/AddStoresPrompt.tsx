import { useState } from 'react';
import { Anchor, Button, Group, Text } from '@stockbot/ui/primitives';

export const ADD_STORES_PROMPT_KEY = 'stockbot:shopping-add-stores-dismissed';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(ADD_STORES_PROMPT_KEY) === '1';
  } catch {
    return false;
  }
}

/** One-line nudge for a household with no stores yet; dismissal is remembered on this device. */
export function AddStoresPrompt() {
  const [dismissed, setDismissed] = useState(readDismissed);
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(ADD_STORES_PROMPT_KEY, '1');
    } catch {
      // The prompt simply shows again next visit.
    }
  };
  return (
    <Group justify="space-between" align="center" wrap="nowrap" role="group" aria-label="Add stores">
      <Text size="sm" c="dimmed">
        Shop at more than one store? <Anchor to="/household#stores" size="sm">Add stores</Anchor>
      </Text>
      <Button size="xs" variant="subtle" onPress={dismiss} aria-label="Dismiss add stores prompt">Dismiss</Button>
    </Group>
  );
}
