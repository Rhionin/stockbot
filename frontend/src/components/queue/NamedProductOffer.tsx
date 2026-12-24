import { useState, useSyncExternalStore } from 'react';
import { offlineBannerActive, subscribeOfflineBanner } from '@stockbot/shared/contract';
import { Anchor, Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import { productPageUrl } from '../product/databaseSites';
import { OffContributionSheet } from '../product/OffContributionSheet';

const storageKey = (householdId: string, productId: string) => `stockbot:off-offer-dismissed:${householdId}:${productId}`;

function dismissed(householdId: string, productId: string): boolean {
  try {
    return window.localStorage.getItem(storageKey(householdId, productId)) !== null;
  } catch {
    return false;
  }
}

function remember(householdId: string, productId: string) {
  try {
    window.localStorage.setItem(storageKey(householdId, productId), '1');
  } catch {
    // Storage is blocked: the offer hides for this visit only.
  }
}

/** A one-time offer to add a product the household just named to Open Food Facts. */
export function NamedProductOffer({ householdId, productId, barcode, name }: { householdId: string; productId: string; barcode: string; name?: string }) {
  const [hidden, setHidden] = useState(() => dismissed(householdId, productId));
  const [sheetOpen, setSheetOpen] = useState(false);
  const offline = useSyncExternalStore(subscribeOfflineBanner, offlineBannerActive, () => false);
  if (hidden || offline) return null;
  const hide = () => {
    remember(householdId, productId);
    setHidden(true);
  };
  return (
    <Stack gap="xs" webHook="named-product-offer">
      <Text size="sm">You named this. Open Food Facts doesn't know it.</Text>
      <Group gap="sm" wrap="wrap">
        <Anchor href={productPageUrl('openfoodfacts', barcode)} external size="sm">Add to Open Food Facts ↗</Anchor>
        {name !== undefined && (
          <Button size="compact-sm" style={{ minHeight: 44 }} onPress={() => setSheetOpen(true)}>Add it here</Button>
        )}
        <Button size="compact-sm" variant="default" style={{ minHeight: 44 }} onPress={hide}>Not now</Button>
      </Group>
      {name !== undefined && (
        <OffContributionSheet opened={sheetOpen} onClose={() => setSheetOpen(false)} barcode={barcode} database="openfoodfacts" name={name} />
      )}
    </Stack>
  );
}
