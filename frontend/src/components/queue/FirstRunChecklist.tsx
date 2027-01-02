import { useCallback, useEffect, useState } from 'react';
import { Anchor, Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import { getInventoryList, getKrogerApp, getScanHistory, listDevices } from '../../api/client';

interface Progress {
  scanned: boolean;
  item: boolean;
  scanner: boolean;
  store: boolean;
}

// Set when the checklist is dismissed or every step is done. Either way it
// never shows again for that household, so it stops asking the server.
const dismissKey = (householdId: string) => `stockbot.firstRun.dismissed.${householdId}`;

function rememberFinished(householdId: string) {
  try {
    window.localStorage.setItem(dismissKey(householdId), '1');
  } catch {
    // Private mode: the card stays hidden for this visit only.
  }
}

const allDone = (progress: Progress) => progress.scanned && progress.item && progress.scanner && progress.store;

function readDismissed(householdId: string): boolean {
  try {
    return window.localStorage.getItem(dismissKey(householdId)) === '1';
  } catch {
    return false;
  }
}

async function loadProgress(householdId: string, userId: string): Promise<Progress> {
  const [history, items, devices, store] = await Promise.all([
    getScanHistory(userId),
    getInventoryList(),
    listDevices(),
    getKrogerApp(householdId),
  ]);
  return {
    scanned: Array.isArray(history) && history.length > 0,
    item: Array.isArray(items) && items.length > 0,
    scanner: Array.isArray(devices) && devices.some((row) => row.kind === 'esp32_scanner' && row.revokedAt == null),
    store: 'configured' in store && store.configured,
  };
}

interface Props {
  householdId: string;
  userId: string;
  /** Scans waiting in the queue; they count as a scan before history catches up. */
  pendingScans: number;
}

/**
 * What a new household should do first, ticked from real state until done or
 * dismissed. A pending scan ticks the scan step at once; the server's history
 * catches up on the next load.
 */
export function FirstRunChecklist({ householdId, userId, pendingScans }: Props) {
  const [dismissed, setDismissed] = useState(() => readDismissed(householdId));
  const [progress, setProgress] = useState<Progress | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (householdId === '' || dismissed) return undefined;
    let live = true;
    loadProgress(householdId, userId)
      .then((next) => {
        if (!live) return;
        if (allDone(next)) {
          rememberFinished(householdId);
          setDismissed(true);
        }
        setProgress(next);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [householdId, userId, dismissed, revision]);

  useEffect(() => {
    if (householdId === '' || dismissed) return undefined;
    const refresh = () => setRevision((n) => n + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [householdId, dismissed]);

  const dismiss = useCallback(() => {
    rememberFinished(householdId);
    setDismissed(true);
  }, [householdId]);

  if (householdId === '' || dismissed || progress === null) return null;
  const scanned = progress.scanned || pendingScans > 0;
  const steps = [
    { done: scanned, label: 'Scan something with the camera', link: null },
    { done: progress.item, label: 'Add an item by hand', link: null },
    { done: progress.scanner, label: 'Connect a scanner', link: { to: '/devices', text: 'Scanner setup' } },
    { done: progress.store, label: 'Set up a store', link: { to: '/household#store-app', text: 'Store setup' } },
  ];
  if (steps.every((step) => step.done)) return null;

  return (
    <Stack gap={4} webHook="first-run-checklist" role="region" aria-label="Getting started">
      <Group justify="space-between" align="center" wrap="nowrap">
        <Text fw={600} size="sm">Getting started</Text>
        <Button size="compact-xs" variant="subtle" onPress={dismiss}>Dismiss checklist</Button>
      </Group>
      <ul>
        {steps.map((step) => (
          <li key={step.label}>
            <Text size="sm">
              <span aria-hidden="true">{step.done ? '✓ ' : '○ '}</span>
              <span>{step.label}</span>
              <span className="first-run-state">{step.done ? ' (done)' : ''}</span>
              {!step.done && step.link !== null && <>{' '}<Anchor to={step.link.to} size="sm">{step.link.text}</Anchor></>}
            </Text>
          </li>
        ))}
      </ul>
    </Stack>
  );
}
