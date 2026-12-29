import { useState } from 'react';
import { Anchor, Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import { DATABASE_NAMES } from './databaseNames';
import { productPageUrl, siteHost } from './databaseSites';
import { OffContributionSheet } from './OffContributionSheet';
import type { OffProduct } from './offProduct';

const COPY_FAILED_SENTENCE = "Couldn't copy. Select the barcode and copy it.";

type CopyStatus = 'idle' | 'copied' | 'failed';

export function OpenFoodFactsRow({ product, barcode, name: productName, quantity }: { product: OffProduct; barcode: string; name?: string; quantity?: string }) {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const [sheetOpen, setSheetOpen] = useState(false);
  const database = product.externalSource ?? 'openfoodfacts';
  const name = DATABASE_NAMES[database];
  const url = productPageUrl(database, barcode);
  const external = product.source === 'external';
  const hasPhoto = Boolean(product.imageUrl);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(barcode);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  };

  let text: string;
  let linkLabel: string;
  if (external && hasPhoto) {
    text = `From ${name}`;
    linkLabel = `View on ${name} ↗`;
  } else if (external) {
    text = `Missing a front photo on ${name}.`;
    linkLabel = `Add a photo on ${name} ↗`;
  } else {
    text = `Not in ${name} yet. Adding it helps everyone who scans it.`;
    linkLabel = `Add it on ${name} ↗`;
  }
  const canCopy = !(external && hasPhoto);
  const canAddHere = productName !== undefined && !(external && hasPhoto);

  return (
    <Stack gap="xs" webHook="open-food-facts-row">
      <Text size="sm" fw={600}>{text}</Text>
      <Group gap="sm" wrap="wrap" align="center">
        <Anchor href={url} external size="sm" webHook="open-food-facts-link">{linkLabel}</Anchor>
        {canAddHere && (
          <Button size="compact-sm" style={{ minHeight: 44 }} onPress={() => setSheetOpen(true)}>
            {external ? 'Add a photo' : 'Add it'}
          </Button>
        )}
        {canCopy && (
          <Button size="compact-sm" variant="default" style={{ minHeight: 44 }} onPress={() => { void copy(); }}>
            Copy barcode
          </Button>
        )}
        {status === 'copied' && <Text size="sm" role="status">Copied</Text>}
        {status === 'failed' && <Text size="sm" role="alert">{COPY_FAILED_SENTENCE}</Text>}
      </Group>
      {canAddHere && (
        <OffContributionSheet opened={sheetOpen} onClose={() => setSheetOpen(false)} barcode={barcode} database={database} name={productName} quantity={quantity} />
      )}
      <Text size="xs" c="dimmed">Opens {siteHost(database)}. You'll sign in there.</Text>
    </Stack>
  );
}
