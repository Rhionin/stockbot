import { useCallback, useEffect, useState } from 'react';
import { Button, Group, Stack, Text, Title } from '@stockbot/ui/primitives';
import { hostedErrorSentence, type Device } from '@stockbot/shared/contract';
import { CONNECT_SCANNER_OR_HUB_LABEL, resolveWallBarcodeSettings } from './kitCopy456';
import { ApiError, listDevices } from '../../api/client';
import { useHouseholdSession } from '../auth/householdSession';
import { DeviceScannerList } from './deviceScannerShared';
import { useLiveHint } from './liveHints';
import { PairingDialog } from './PairingDialog';
import { WallBarcodeSheetModal } from './WallBarcodeSheetModal';
import { deviceTouchTarget } from './touchTarget';

export function DevicesPage() {
  const { auth } = useHouseholdSession();
  const active = auth?.households.find((row) => row.id === auth.activeHouseholdId) ?? null;
  const owner = active?.role === 'owner';
  const householdName = active?.name ?? 'this household';
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState('');
  const [pairing, setPairing] = useState(false);
  const [wallSheet, setWallSheet] = useState(false);

  const load = useCallback(async () => {
    try {
      setDevices(await listDevices());
      setError('');
    } catch (requestError) {
      setError(requestError instanceof ApiError ? hostedErrorSentence(requestError.code) : 'Stockbot could not load devices.');
    }
  }, []);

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
        onDevicesChange={setDevices}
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
