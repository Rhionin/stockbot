import { useMemo, useState } from 'react';
import { Button, Group, Modal, Stack, Text } from '@stockbot/ui/primitives';
import type { Device } from '@stockbot/shared/contract';
import {
  SYMCODE_DISCLOSURE_LABEL,
  defaultWallBarcodeSettings,
  resolveWallBarcodeSettings,
} from './kitCopy456';
import { useKitPrintRoot } from './kitPrintUtils';
import { WallKitPrintSheet } from './wallKitPrintSheet';
import { PrintableBarcode } from './printableBarcode';

export function WallBarcodeSheetModal({
  opened,
  onClose,
  devices = [],
}: {
  opened: boolean;
  onClose: () => void;
  devices?: Device[];
}) {
  const [symcodeOpen, setSymcodeOpen] = useState(false);
  const { printing, print } = useKitPrintRoot();
  const settings = devices.length > 0
    ? resolveWallBarcodeSettings(devices)
    : defaultWallBarcodeSettings();
  const scannerName = useMemo(() => {
    const scanners = devices.filter((row) => row.kind === 'esp32_scanner' && row.revokedAt == null);
    const [only] = scanners;
    if (scanners.length === 1 && only) return only.label?.trim() || undefined;
    return undefined;
  }, [devices]);

  return (
    <Modal opened={opened} onClose={onClose} title="Wall barcodes" size="lg">
      <Stack gap="md">
        <div
          className="kit-print-root wall-kit-print-root"
          data-testid="wall-kit-print-root"
          data-printing={printing ? 'true' : 'false'}
        >
          <WallKitPrintSheet settings={settings} scannerName={scannerName} />
          {symcodeOpen && printing && (
            <section className="kit-wall-panel wall-sheet-symcode-print" aria-label="Symcode QR disable">
              <p className="kit-wall-panel-title">Symcode handheld only: turn off QR codes</p>
              <PrintableBarcode value="%%SpecCode99" moduleMm={0.5} heightMm={14} />
              <p className="kit-wall-panel-copy">
                Scan this once after connecting a Symcode handheld so it ignores QR codes on food packages. The built-in scanner already does this.
              </p>
            </section>
          )}
        </div>
        <div className="pairing-screen-only wall-sheet-screen-extra">
          <button
            type="button"
            className="storage-barcode-symcode-disclosure device-touch-target"
            aria-expanded={symcodeOpen}
            onClick={() => setSymcodeOpen((open) => !open)}
          >
            {SYMCODE_DISCLOSURE_LABEL}
          </button>
          {symcodeOpen && (
            <Stack mt="sm" gap="sm" webHook="storage-barcode-symcode-panel">
              <Text webHook="storage-barcode-badge storage-barcode-badge-lg" fw={600}>
                Symcode handheld only: turn off QR codes
              </Text>
              <PrintableBarcode value="%%SpecCode99" moduleMm={0.6} heightMm={18} />
              <Text size="sm">
                Scan this once after connecting a Symcode handheld so it ignores QR codes on food packages. The built-in scanner already does this.
              </Text>
            </Stack>
          )}
        </div>
        <div className="pairing-screen-only">
          <Group justify="flex-end">
            <Button variant="default" onPress={onClose}>Close</Button>
            <Button onPress={print}>Print</Button>
          </Group>
        </div>
      </Stack>
    </Modal>
  );
}
