import { useState } from 'react';
import { VisuallyHidden } from '@mantine/core';
import { Alert, Button, Stack } from '@stockbot/ui/primitives';
import { batchCommitScanEntries } from '../../api/client';
import { ServerNoticeError, UnreachableError, type BatchCommitResponse } from '@stockbot/shared/contract';
import { clearOfflineNotice } from './offlineNotice';

export interface BatchReviewPanelProps {
  selectedIds: string[];
  onComplete: (response: BatchCommitResponse) => void;
  onStart?: () => void;
}

export const BatchReviewPanel = ({ selectedIds, onComplete, onStart }: BatchReviewPanelProps) => {
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleApprove = async () => {
    setSubmitting(true);
    setError('');
    onStart?.();
    try {
      const response = await batchCommitScanEntries({
        scanEntryIds: selectedIds,
        commit: true,
      });
      clearOfflineNotice();
      onComplete(response);
    } catch (requestError) {
      if (!(requestError instanceof UnreachableError) && !(requestError instanceof ServerNoticeError)) {
        setError('Unable to confirm selected scans.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Stack role="region" aria-labelledby="confirm-heading" gap={4} style={{ flexGrow: 0, flexShrink: 0, flexBasis: 'auto' }}>
      <VisuallyHidden>
        <h2 id="confirm-heading">Confirm scans</h2>
      </VisuallyHidden>
      <Button
        size="compact-xs"
        onPress={() => void handleApprove()}
        disabled={selectedIds.length === 0}
        loading={submitting}
        aria-label={`Confirm ${selectedIds.length} selected scans`}
      >
        Confirm {selectedIds.length}
      </Button>
      {error !== '' && (
        <Alert color="red" py={4}>
          {error}
        </Alert>
      )}
    </Stack>
  );
};
