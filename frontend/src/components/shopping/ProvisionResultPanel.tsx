import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Anchor, Button, CloseButton, Group, Loader, Stack, Text, Title } from '@stockbot/ui/primitives';
import type { ProviderInfo, ProvisionReport } from '@stockbot/shared/types';
import { keyedByOccurrence } from '@stockbot/shared/indexed';
import {
  PROVISION_CHECK_IN_CART,
  PROVISION_CHECK_NOT_IN_CART,
  PROVISION_MARKED_IN_CART,
  PROVISION_MARKED_NOT_IN_CART,
  PROVISION_RESULT_PANEL_LABEL,
  PROVISION_ROW_CAP,
  PROVISION_SENT_SHOW_ALL_THRESHOLD,
  PROVISION_SHOW_ALL_THRESHOLD,
  PROVISION_UNDO_LABEL,
  PROVISION_RESOLVE_FAILED_LEAD,
  PROVISION_RESOLVE_TRY_AGAIN,
  PROVISION_RESOLVE_UNDO_MS,
  groupProvisionResults,
  provisionCheckInCartAria,
  provisionCheckNotInCartAria,
  provisionCheckRowLabel,
  provisionItemReasonLine,
  provisionPartialReconnectPrompt,
  provisionNothingSentReconnectLabel,
  provisionRowRetryAria,
  provisionSectionHeadingCheck,
  provisionSectionHeadingCouldntSend,
  provisionSectionHeadingSent,
  provisionStoreLabel,
  provisionUndoAria,
  provisionSummaryCopy,
  provisionWholeRequestActionLabel,
  provisionWholeRequestMessage,
  type ProvisionWholeRequestError,
} from '@stockbot/shared/provisionExportUX';
import { krogerAppAskAdminConnect, storeNameContext, type StoreNameContext } from '@stockbot/shared/krogerAppCopy';
import { dedupeConcurrentSave } from './provisionInFlightSave';

const headingWeight = { fontWeight: '600' } as const;

export type CheckResolution = 'in' | 'not';

export interface ProvisionResultPanelProps {
  report: ProvisionReport | null;
  envelopeError?: ProvisionWholeRequestError;
  householdAdmin?: boolean;
  provider: ProviderInfo | null;
  storeName?: string | null;
  cartUrl?: string;
  onDismiss: () => void;
  onTryAgain: () => void;
  onReconnect: () => void;
  onResolveUnknown: (entryId: string, reachedProvider: boolean) => Promise<void>;
  /** Set to a function that commits every pending choice and resolves false if any save failed. */
  /** Called when flush/dismiss/send is blocked because one or more row saves failed. */
  onBlockedSave?: (failedEntryIds: string[]) => void;
  /** Called when every pending row save has succeeded again. */
  onBlockedSaveCleared?: () => void;
  /** A retried save worked but others still failed; the Send hint count goes down. */
  onBlockedSaveRemaining?: (failedCount: number) => void;
  flushRef?: MutableRefObject<((options?: { blockedSend?: boolean }) => true | Promise<boolean>) | null>;
  canConnect?: boolean;
  connectNoticeCtx?: StoreNameContext;
}

const NothingSentEnvelope = ({
  code,
  storeLabel,
  householdAdmin,
  canConnect,
  connectNoticeCtx,
  onDismiss,
  onTryAgain,
  onReconnect,
}: {
  code: ProvisionWholeRequestError;
  storeLabel: string;
  householdAdmin?: boolean;
  canConnect: boolean;
  connectNoticeCtx: StoreNameContext;
  onDismiss: () => void;
  onTryAgain: () => void;
  onReconnect: () => void;
}) => {
  const message = provisionWholeRequestMessage(code, storeLabel, { householdAdmin });
  let actionLabel = provisionWholeRequestActionLabel(code, storeLabel, { householdAdmin });
  const reconnect = code === 'reconnect_required';
  const setupPath = code === 'not_configured' && householdAdmin === true;
  const adminConnectNotice = reconnect && !canConnect ? krogerAppAskAdminConnect(connectNoticeCtx) : '';
  if (adminConnectNotice !== '') {
    actionLabel = undefined;
  }

  return (
    <Stack
      webHook="provision-result-panel"
      gap="xs"
      role="status"
      aria-live="polite"
      aria-label={PROVISION_RESULT_PANEL_LABEL}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Title order={3} size="sm" style={headingWeight}>
          {PROVISION_RESULT_PANEL_LABEL}
        </Title>
        <CloseButton
          webHook="provision-result-dismiss"
          aria-label="Dismiss cart send result"
          onPress={onDismiss}
        />
      </Group>
      <Text size="sm">{message}</Text>
      {adminConnectNotice !== '' && (
        <Text size="sm">{adminConnectNotice}</Text>
      )}
      {actionLabel !== undefined && (
        setupPath ? (
          <Button
            webHook="provision-result-action"
            variant="light"
            to="/household"
            onPress={onDismiss}
          >
            {actionLabel}
          </Button>
        ) : (
          <Button
            webHook="provision-result-action"
            variant="light"
            onPress={reconnect ? onReconnect : onTryAgain}
          >
            {actionLabel}
          </Button>
        )
      )}
    </Stack>
  );
};

export const ProvisionResultPanel = ({
  report,
  envelopeError,
  householdAdmin,
  provider,
  storeName,
  cartUrl,
  onDismiss,
  onTryAgain,
  onReconnect,
  onResolveUnknown,
  flushRef,
  onBlockedSave,
  onBlockedSaveCleared,
  onBlockedSaveRemaining,
  canConnect = true,
  connectNoticeCtx,
}: ProvisionResultPanelProps) => {
  const noticeCtx = connectNoticeCtx ?? storeNameContext(null);
  const [showAllNotAdded, setShowAllNotAdded] = useState(false);
  const [showAllSent, setShowAllSent] = useState(false);
  const [resolved, setResolved] = useState<Record<string, CheckResolution>>({});
  const [committed, setCommitted] = useState<Record<string, true>>({});
  const [savingRows, setSavingRows] = useState<Record<string, true>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // A choice stays local until the undo window ends: the server's ledger advance can't be undone.
  const pending = useRef<Record<string, { choice: CheckResolution; timer: ReturnType<typeof setTimeout> }>>({});
  const failedRetry = useRef<Record<string, CheckResolution>>({});
  const inFlight = useRef<Record<string, Promise<boolean>>>({});
  const resolveRef = useRef(onResolveUnknown);
  useEffect(() => {
    resolveRef.current = onResolveUnknown;
  }, [onResolveUnknown]);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const storeLabel = provisionStoreLabel(storeName ?? provider?.displayName);
  const groups = useMemo(
    () => (report !== null ? groupProvisionResults(report) : null),
    [report],
  );
  const legacyEnvelope = groups?.wholeRequestError;
  const blockingCode = envelopeError ?? legacyEnvelope;

  const summary = useMemo(() => {
    if (groups === null) return { lines: [] as string[] };
    return provisionSummaryCopy({ N: groups.N, M: groups.M, U: groups.U }, storeLabel);
  }, [groups, storeLabel]);

  const notAddedVisible = groups === null || showAllNotAdded || groups.notAdded.length <= PROVISION_SHOW_ALL_THRESHOLD
    ? (groups?.notAdded ?? []).slice(0, PROVISION_ROW_CAP)
    : groups.notAdded.slice(0, PROVISION_SHOW_ALL_THRESHOLD);
  const notAddedHidden = (groups?.notAdded.length ?? 0) - notAddedVisible.length;

  const sentVisible = groups === null || showAllSent || groups.sentRows.length <= PROVISION_SENT_SHOW_ALL_THRESHOLD
    ? (groups?.sentRows ?? []).slice(0, PROVISION_ROW_CAP)
    : groups.sentRows.slice(0, PROVISION_SENT_SHOW_ALL_THRESHOLD);
  const sentHidden = (groups?.sentRows.length ?? 0) - sentVisible.length;

  // The alert renders after the failed save settles, so wait a few frames for Try again.
  const focusRowRetry = useCallback((entryId: string) => {
    const attempt = (framesLeft: number) => {
      requestAnimationFrame(() => {
        const retry = rowRefs.current[entryId]?.querySelector("[data-ui~='provision-row-retry']");
        if (retry instanceof HTMLButtonElement) {
          retry.focus();
        } else if (framesLeft > 0) {
          attempt(framesLeft - 1);
        }
      });
    };
    attempt(5);
  }, []);

  const rowHasFocus = (entryId: string) => {
    const row = rowRefs.current[entryId];
    return row !== null && row !== undefined && row.contains(document.activeElement);
  };

  const focusRow = (entryId: string) => {
    requestAnimationFrame(() => {
      const row = rowRefs.current[entryId];
      if (row === null || row === undefined) return;
      const retry = row.querySelector("[data-ui~='provision-row-retry']");
      if (retry instanceof HTMLButtonElement) {
        retry.focus();
        return;
      }
      const button = row.querySelector('button');
      if (button instanceof HTMLButtonElement) {
        button.focus();
        return;
      }
      const fallback = row.querySelector('[data-provision-row-focus]');
      if (fallback instanceof HTMLElement) fallback.focus();
    });
  };

  const announceBlocked = useCallback((failedIds: string[], blockedSend: boolean) => {
    const first = failedIds[0];
    if (first !== undefined) {
      rowRefs.current[first]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      focusRowRetry(first);
    }
    if (blockedSend) {
      onBlockedSave?.(failedIds);
    }
  }, [focusRowRetry, onBlockedSave]);

  const persistChoice = useCallback((entryId: string, choice: CheckResolution, ok: boolean) => {
    if (ok) {
      delete failedRetry.current[entryId];
      setCommitted((prev) => ({ ...prev, [entryId]: true }));
      setResolved((prev) => ({ ...prev, [entryId]: choice }));
      setRowErrors((prev) => {
        const next = { ...prev };
        delete next[entryId];
        return next;
      });
      // The Send hint stays until every failed save is fixed.
      const remaining = Object.keys(failedRetry.current).length;
      if (remaining === 0) onBlockedSaveCleared?.();
      else onBlockedSaveRemaining?.(remaining);
      return;
    }
    failedRetry.current[entryId] = choice;
    setResolved((prev) => {
      const next = { ...prev };
      delete next[entryId];
      return next;
    });
    setRowErrors((prev) => ({ ...prev, [entryId]: PROVISION_RESOLVE_FAILED_LEAD }));
  }, [onBlockedSaveCleared, onBlockedSaveRemaining]);

  const saveChoice = useCallback((entryId: string, choice: CheckResolution): Promise<boolean> => {
    return dedupeConcurrentSave(inFlight.current, entryId, () => {
      setSavingRows((prev) => ({ ...prev, [entryId]: true }));
      // Undo or Try again is about to hide; keep focus in the row, never on body. Leave focus alone elsewhere.
      if (rowHasFocus(entryId)) rowRefs.current[entryId]?.focus();
      return resolveRef.current(entryId, choice === 'in').then(
        () => {
          persistChoice(entryId, choice, true);
          return true;
        },
        () => {
          persistChoice(entryId, choice, false);
          return false;
        },
      ).finally(() => {
        delete inFlight.current[entryId];
        setSavingRows((prev) => {
          const next = { ...prev };
          delete next[entryId];
          return next;
        });
        // On success the row container keeps focus; on failure Try again takes it.
        if (rowHasFocus(entryId) && failedRetry.current[entryId] !== undefined) focusRowRetry(entryId);
      });
    });
  }, [focusRowRetry, persistChoice]);

  const commit = useCallback((entryId: string): Promise<boolean> => {
    const item = pending.current[entryId];
    if (item === undefined) {
      const retry = failedRetry.current[entryId];
      if (retry !== undefined) return saveChoice(entryId, retry);
      return Promise.resolve(true);
    }
    clearTimeout(item.timer);
    const choice = item.choice;
    delete pending.current[entryId];
    return saveChoice(entryId, choice);
  }, [saveChoice]);

  const retryRowSave = (entryId: string) => {
    const choice = failedRetry.current[entryId];
    if (choice === undefined) return;
    void saveChoice(entryId, choice);
  };

  // Returns true at once when nothing is waiting, so a new send clears the old result without a tick.
  const flushAll = useCallback((options?: { blockedSend?: boolean }): true | Promise<boolean> => {
    const jobs: { id: string; promise: Promise<boolean> }[] = [];
    for (const [id, promise] of Object.entries(inFlight.current)) {
      jobs.push({ id, promise });
    }
    for (const id of Object.keys(pending.current)) {
      jobs.push({ id, promise: commit(id) });
    }
    // A save that already failed must not be dropped: retry it before dismiss or a new send.
    for (const [id, choice] of Object.entries(failedRetry.current)) {
      if (jobs.some((job) => job.id === id)) continue;
      jobs.push({ id, promise: saveChoice(id, choice) });
    }
    if (jobs.length === 0) {
      onBlockedSaveCleared?.();
      return true;
    }
    const blockedSend = options?.blockedSend === true;
    return Promise.all(jobs.map((job) => job.promise.then((ok) => ({ id: job.id, ok })))).then((results) => {
      const failed = results.filter((result) => !result.ok).map((result) => result.id);
      if (failed.length > 0) {
        announceBlocked(failed, blockedSend);
        return false;
      }
      onBlockedSaveCleared?.();
      return true;
    });
  }, [announceBlocked, commit, onBlockedSaveCleared, saveChoice]);

  const flushAllRef = useRef(flushAll);
  useLayoutEffect(() => {
    flushAllRef.current = flushAll;
  });

  useLayoutEffect(() => {
    if (flushRef !== undefined) {
      flushRef.current = (options) => flushAllRef.current(options);
    }
    return () => {
      if (flushRef !== undefined) flushRef.current = null;
    };
  }, [flushRef]);

  useEffect(() => {
    const onPageHide = () => void flushAllRef.current();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  useEffect(() => () => {
    // Leaving the page ends the undo window. Dismiss and a new send flush first, so they can keep the panel on failure.
    void flushAllRef.current();
  }, []);

  const confirmCheck = (entryId: string, reachedProvider: boolean) => {
    if (entryId === '') return;
    const choice: CheckResolution = reachedProvider ? 'in' : 'not';
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[entryId];
      return next;
    });
    setResolved((prev) => ({ ...prev, [entryId]: choice }));
    pending.current[entryId] = {
      choice,
      timer: setTimeout(() => commit(entryId), PROVISION_RESOLVE_UNDO_MS),
    };
    focusRow(entryId);
  };

  const undoResolution = (entryId: string) => {
    const item = pending.current[entryId];
    if (item === undefined) return;
    clearTimeout(item.timer);
    delete pending.current[entryId];
    setResolved((prev) => {
      const next = { ...prev };
      delete next[entryId];
      return next;
    });
    focusRow(entryId);
  };

  const dismiss = async () => {
    // Keep the panel when a save fails, so the row alert stays visible.
    if (await flushAll()) onDismiss();
  };

  if (blockingCode !== undefined) {
    return (
      <NothingSentEnvelope
        code={blockingCode}
        storeLabel={storeLabel}
        householdAdmin={householdAdmin}
        canConnect={canConnect}
        connectNoticeCtx={noticeCtx}
        onDismiss={onDismiss}
        onTryAgain={onTryAgain}
        onReconnect={onReconnect}
      />
    );
  }

  if (groups === null || report === null) {
    return null;
  }

  const reconnectLabel = provisionNothingSentReconnectLabel(storeLabel);

  return (
    <Stack
      webHook="provision-result-panel"
      gap="xs"
      role="status"
      aria-live="polite"
      aria-label={PROVISION_RESULT_PANEL_LABEL}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Title order={3} size="sm" style={headingWeight}>
          {PROVISION_RESULT_PANEL_LABEL}
        </Title>
        <CloseButton
          webHook="provision-result-dismiss"
          aria-label="Dismiss cart send result"
          onPress={() => void dismiss()}
        />
      </Group>
      {summary.lines.map((line) => (
        <Text key={line} size="sm">{line}</Text>
      ))}
      {summary.cartConfirmLine !== undefined && (
        <Text size="sm" c="dimmed">{summary.cartConfirmLine}</Text>
      )}
      {summary.openCartLabel !== undefined && cartUrl !== undefined && cartUrl !== '' && (
        <Anchor webHook="provision-result-link" href={cartUrl} external size="sm">
          {summary.openCartLabel}
        </Anchor>
      )}

      {groups.N > 0 && groups.sentRows.length > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={600}>{provisionSectionHeadingSent(groups.N)}</Text>
          {keyedByOccurrence(sentVisible, (row) => `${row.entryId}-${row.name}`).map(({ key, item: row }) => (
            <Text key={key} size="sm" webHook="provision-result-item">
              {row.name}
            </Text>
          ))}
          {!showAllSent && sentHidden > 0 && (
            <Button
              webHook="provision-result-action"
              variant="subtle"
              size="compact-sm"
              onPress={() => setShowAllSent(true)}
            >
              {`Show all ${groups.sentRows.length}`}
            </Button>
          )}
        </Stack>
      )}

      {groups.M > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={600}>{provisionSectionHeadingCouldntSend(groups.M)}</Text>
          {keyedByOccurrence(notAddedVisible, (row) => `${row.entryId}-${row.name}`).map(({ key, item: row }) => (
            <Text key={key} size="sm" webHook="provision-result-item">
              {provisionItemReasonLine(row.name, storeLabel, row.reason, row, report.reconnectRequired === true)}
            </Text>
          ))}
          {!showAllNotAdded && notAddedHidden > 0 && (
            <Button
              webHook="provision-result-action"
              variant="subtle"
              size="compact-sm"
              onPress={() => setShowAllNotAdded(true)}
            >
              {`Show all ${groups.notAdded.length}`}
            </Button>
          )}
        </Stack>
      )}

      {groups.U > 0 && (
        <Stack gap="xs">
          <Text size="sm" fw={600}>{provisionSectionHeadingCheck(groups.U)}</Text>
          {groups.check.slice(0, PROVISION_ROW_CAP).map((row) => {
            const entryId = row.entryId;
            const choice = entryId !== '' ? resolved[entryId] : undefined;
            const saving = entryId !== '' && savingRows[entryId] === true;
            return (
              <div
                key={entryId || row.name}
                className="provision-check-row"
                role="group"
                aria-label={row.name}
                tabIndex={-1}
                ref={(node) => {
                  if (entryId !== '') rowRefs.current[entryId] = node;
                }}
              >
                <Stack gap={4} webHook="provision-result-item">
                  <Text size="sm">{provisionCheckRowLabel(row)}</Text>
                {entryId !== '' && rowErrors[entryId] !== undefined && (
                  <Stack gap={4} role="alert">
                    <Text size="sm" c="red">{rowErrors[entryId]}</Text>
                    <Button
                      webHook="provision-result-action provision-row-retry"
                      size="compact-sm"
                      variant="light"
                      aria-label={provisionRowRetryAria(row.name)}
                      loading={saving}
                      onPress={() => retryRowSave(entryId)}
                    >
                      {PROVISION_RESOLVE_TRY_AGAIN}
                    </Button>
                  </Stack>
                )}
                {entryId !== '' && choice === undefined && rowErrors[entryId] === undefined && (
                  <Group gap="xs" wrap="wrap">
                    <Button
                      webHook="provision-result-action"
                      size="compact-sm"
                      variant="light"
                      aria-label={provisionCheckInCartAria(row.name)}
                      onPress={() => confirmCheck(entryId, true)}
                    >
                      {PROVISION_CHECK_IN_CART}
                    </Button>
                    <Button
                      webHook="provision-result-action"
                      size="compact-sm"
                      variant="default"
                      aria-label={provisionCheckNotInCartAria(row.name)}
                      onPress={() => confirmCheck(entryId, false)}
                    >
                      {PROVISION_CHECK_NOT_IN_CART}
                    </Button>
                  </Group>
                )}
                {entryId !== '' && choice !== undefined && rowErrors[entryId] === undefined && (
                  <Group gap="xs" wrap="wrap" align="center" webHook="provision-check-marked">
                    <Text size="sm">
                      {choice === 'in' ? PROVISION_MARKED_IN_CART : PROVISION_MARKED_NOT_IN_CART}
                    </Text>
                    {saving && (
                      <Loader webHook="provision-row-saving-spinner" size="xs" />
                    )}
                    {committed[entryId] !== true && !saving && (
                      <Button
                        webHook="provision-result-action"
                        size="compact-sm"
                        variant="subtle"
                        aria-label={provisionUndoAria(row.name)}
                        onPress={() => undoResolution(entryId)}
                      >
                        {PROVISION_UNDO_LABEL}
                      </Button>
                    )}
                  </Group>
                )}
                </Stack>
              </div>
            );
          })}
        </Stack>
      )}

      {report.reconnectRequired === true && (
        <Stack gap="xs">
          <Text size="sm">{provisionPartialReconnectPrompt(storeLabel, groups.N)}</Text>
          {canConnect ? (
            <Button
              webHook="provision-result-action"
              variant="light"
              onPress={onReconnect}
            >
              {reconnectLabel}
            </Button>
          ) : (
            <Text size="sm">{krogerAppAskAdminConnect(noticeCtx)}</Text>
          )}
        </Stack>
      )}
    </Stack>
  );
};
