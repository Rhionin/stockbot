import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Group, Modal, Stack, Text, Title } from '@stockbot/ui/primitives';
import { useWindowDimensions } from 'react-native';
import { PAIRING_EXPIRED_SENTENCE, hostedErrorSentence, type PairingCode } from '@stockbot/shared/contract';
import {
  PAIRING_DIALOG_STEP_TWO,
  PAIRING_DIALOG_WIFI_SETUP_STEP_ONE,
  PRINT_PAIRING_CODE_LABEL,
  PRINT_ACTUAL_SIZE_INSTRUCTION,
  defaultWallBarcodeSettings,
  pairingDialogTitle,
  pairingKeyboardFallback,
  setupSheetExpiryLine,
  type WallBarcodeSettings,
} from './kitCopy456';
import { ApiError, getPairing, startPairing } from '../../api/client';
import { useKitPrintRoot } from './kitPrintUtils';
import { SetupKitPrintSheet } from './setupKitPrintSheet';
import { Code128Mark } from './symbols';

export function PairingDialog({
  opened,
  householdName,
  onClose,
  pairingContext = 'scanner',
  wallBarcodeSettings,
}: {
  opened: boolean;
  householdName: string;
  onClose: () => void;
  pairingContext?: 'scanner' | 'devices';
  wallBarcodeSettings?: WallBarcodeSettings;
}) {
  const [code, setCode] = useState<PairingCode | null>(null);
  const [expired, setExpired] = useState(false);
  const [issueError, setIssueError] = useState('');
  const [issuing, setIssuing] = useState(false);
  const wallSettings = wallBarcodeSettings ?? defaultWallBarcodeSettings();
  const hubKeyboardLine = code && pairingContext === 'devices'
    ? pairingKeyboardFallback(code.barcodeValue, 'hub')
    : null;
  const { printing, print } = useKitPrintRoot();
  const narrowPhone = useWindowDimensions().width < 400;

  // Bumped by every issue and by closing, so an answer meant for an earlier
  // code or an earlier opening of the dialog never lands on the current one.
  const generation = useRef(0);

  const issue = useCallback(async () => {
    const request = ++generation.current;
    const stale = () => request !== generation.current;
    setIssuing(true);
    setIssueError('');
    try {
      const next = await startPairing();
      if (stale()) return;
      setCode(next);
      setExpired(new Date(next.expiresAt).getTime() <= Date.now());
    } catch (requestError) {
      if (stale()) return;
      if (requestError instanceof ApiError && requestError.code !== '') {
        setIssueError(hostedErrorSentence(requestError.code));
      } else {
        setIssueError("Can't reach the server. Check your connection and try again.");
      }
      setCode(null);
    } finally {
      if (!stale()) setIssuing(false);
    }
  }, []);

  useEffect(() => {
    if (!opened) return undefined;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void issue();
    });
    return () => {
      cancelled = true;
      generation.current += 1;
      setCode(null);
      setExpired(false);
      setIssueError('');
      setIssuing(false);
    };
  }, [opened, issue]);

  useEffect(() => {
    if (!opened || code === null || expired) return undefined;
    const polled = generation.current;
    const timer = window.setInterval(() => {
      if (new Date(code.expiresAt).getTime() <= Date.now()) {
        setExpired(true);
        return;
      }
      void getPairing(code.pairingId).then((lookup) => {
        if (polled !== generation.current) return;
        if (lookup.status === 'expired') setExpired(true);
        if (lookup.status === 'complete') onClose();
      }).catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [opened, code, expired, onClose]);

  const barcodeValue = code?.barcodeValue ?? code?.code ?? '';
  const spaced = barcodeValue.split('').join(' ');

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={pairingDialogTitle(pairingContext)}
      size="lg"
      fullScreen={narrowPhone}
      bodyWebHook="pairing-dialog-modal-body"
      closeWebHook="pairing-dialog-close"
    >
      {issuing && !code && (
        <Text role="status">Getting a pairing barcode…</Text>
      )}
      {issueError !== '' && (
        <Stack gap="sm">
          <Text role="alert">{issueError}</Text>
          <Button onPress={() => { void issue(); }}>Try again</Button>
        </Stack>
      )}
      {expired && (
        <Stack>
          <Text role="alert">{PAIRING_EXPIRED_SENTENCE}</Text>
          <Button onPress={() => { void issue(); }}>Get a new one</Button>
        </Stack>
      )}
      {code && !expired && (
        <Stack webHook="pairing-dialog-body" gap="md">
          <div className="pairing-screen-only">
            <Text webHook="pairing-spaced" aria-label="Pairing code">{spaced}</Text>
            <Text webHook="pairing-expiry-line">{setupSheetExpiryLine(code.expiresAt)}</Text>
            <Stack gap="xs" webHook="pairing-wifi-setup">
              <Title order={5}>Setting up a brand-new scanner?</Title>
              <Text size="sm">1. {PAIRING_DIALOG_WIFI_SETUP_STEP_ONE}</Text>
              <Text size="sm">2. {PAIRING_DIALOG_STEP_TWO}</Text>
            </Stack>
            <Code128Mark value={barcodeValue} quietZone />
            {hubKeyboardLine && <Text webHook="pairing-keyboard">{hubKeyboardLine}</Text>}
          </div>
          <div
            className="kit-print-root setup-kit-print-root"
            data-testid="setup-kit-print-root"
            data-printing={printing ? 'true' : 'false'}
            hidden={!printing}
          >
            <SetupKitPrintSheet
              householdName={householdName}
              barcodeValue={barcodeValue}
              expiresAt={code.expiresAt}
              wallSettings={wallSettings}
            />
          </div>
          <div className="pairing-screen-only">
            <Stack webHook="pairing-print-actions" gap="xs">
              <Text size="sm" webHook="pairing-print-size-hint">{PRINT_ACTUAL_SIZE_INSTRUCTION}</Text>
              <Group webHook="pairing-dialog-actions">
                <Button webHook="pairing-touch-target" onPress={print} disabled={issuing}>{PRINT_PAIRING_CODE_LABEL}</Button>
                <Button webHook="pairing-touch-target" variant="default" onPress={onClose}>Close</Button>
              </Group>
            </Stack>
          </div>
        </Stack>
      )}
    </Modal>
  );
}
