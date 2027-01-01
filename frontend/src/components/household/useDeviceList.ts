import { useCallback, useEffect, useRef, useState } from 'react';
import type { Device } from '@stockbot/shared/contract';
import { listDevices } from '../../api/client';

export type DeviceListUpdate = (current: Device[]) => Device[];

/**
 * The household's device list. Live hints, the fallback poll, pairing, rename
 * and disconnect all reload it, and those reads can overlap: only the newest
 * read's answer (or failure) lands. A local update, such as a saved scanner
 * setting, also retires every read already in flight, because those reads
 * started before the save and would put the old value back.
 */
export function useDeviceList(): {
  devices: Device[];
  /** Why the newest read failed; null once one succeeds. */
  loadError: unknown;
  load: () => Promise<void>;
  updateDevices: (update: DeviceListUpdate) => void;
} {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loadError, setLoadError] = useState<unknown>(null);
  const generation = useRef(0);

  useEffect(() => () => {
    generation.current += 1;
  }, []);

  const load = useCallback(async () => {
    const request = ++generation.current;
    try {
      const next = await listDevices();
      if (request !== generation.current) return;
      setDevices(next);
      setLoadError(null);
    } catch (requestError) {
      if (request !== generation.current) return;
      setLoadError(requestError);
    }
  }, []);

  const updateDevices = useCallback((update: DeviceListUpdate) => {
    generation.current += 1;
    setDevices(update);
  }, []);

  return { devices, loadError, load, updateDevices };
}
