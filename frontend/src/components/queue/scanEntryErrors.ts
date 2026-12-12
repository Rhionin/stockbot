import { ApiError } from '../../api/client';
import { isStorageFailureCode, ServerNoticeError, UnreachableError } from '@stockbot/shared/contract';

// An unreachable server or a server notice already shows in the queue banner.
export function heldByBanner(error: unknown): boolean {
  return error instanceof UnreachableError || error instanceof ServerNoticeError;
}

export function storageFailure(error: unknown): { code: string; message: string } | null {
  if (!(error instanceof ApiError) || !isStorageFailureCode(error.code)) return null;
  return { code: error.code, message: error.message };
}
