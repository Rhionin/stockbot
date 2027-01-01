import { useEffect, useState } from 'react';
import { Button, Group, Stack, Text, Title } from '@stockbot/ui/primitives';
import { hostedErrorSentence } from '@stockbot/shared/contract';
import { CONNECT_SCANNER_OR_HUB_LABEL, resolveWallBarcodeSettings } from './kitCopy456';
import { ApiError } from '../../api/client';
import { useHouseholdSession } from '../auth/householdSession';
import { DeviceScannerList } from './deviceScannerShared';
import { useLiveHint } from './liveHints';
import { useDeviceList } from './useDeviceList';
import { PairingDialog } from './PairingDialog';
import { WallBarcodeSheetModal } from './WallBarcodeSheetModal';
import { deviceTouchTarget } from './touchTarget';

function loadErrorSentence(loadError: unknown): string {
  if (loadError === null) return '';
  return loadError instanceof ApiError ? hostedErrorSentence(loadError.code) : 'Stockbot could not load devices.';
}

export function DevicesPage() {
  const { auth } = useHouseholdSession();
  const active = auth?.households.find((row) => row.id === auth.activeHouseholdId) ?? null;
  const owner = active?.role === 'owner';
  const householdName = active?.name ?? 'this household';
  const { devices, loadError, load, updateDevices } = useDeviceList();
  const error = loadErrorSentence(loadError);
  const [pairing, setPairing] = useState(false);
  const [wallSheet, setWallSheet] = useState(false);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  useLiveHint(['devices'], load, 10_000);

  return (
    <Stack maw={672} gap="lg">
      <Group justify="space-between" wrap="wrap">
        <Title order={2}>Devices</Title>
        <Group gap="sm" wrap="wrap">
          <Button style={deviceTouchTarget} onPress={() => setPairing(true)}>{CONNECT_SCANNER_OR_HUB_LABEL}</Button>
          <Button style={deviceTouchTarget} variant="default" onPress={() => setWallSheet(true)}>
            Print wall barcodes
          </Button>
        </Group>
      </Group>
      {error !== '' && <Text role="alert">{error}</Text>}
      <DeviceScannerList
        devices={devices}
        isOwner={owner}
        onDevicesChange={updateDevices}
        onReload={load}
      />
      <PairingDialog
        opened={pairing}
        householdName={householdName}
        pairingContext="devices"
        wallBarcodeSettings={resolveWallBarcodeSettings(devices)}
        onClose={() => {
          setPairing(false);
          void load();
        }}
      />
      <WallBarcodeSheetModal opened={wallSheet} onClose={() => setWallSheet(false)} devices={devices} />
    </Stack>
  );
}
