import { OFFLINE_SENTENCE, UnreachableError } from '@stockbot/shared/contract';
import { ApiError } from '../../api/client';

/**
 * The sentence shown beside the control that failed. Offline uses the shared sentence; a
 * Stockbot-coded server message is kept because it names the cause; anything else gets the
 * action's own sentence rather than a raw server or network message.
 */
export function actionFailure(error: unknown, fallback: string): string {
  if (error instanceof UnreachableError) return OFFLINE_SENTENCE;
  if (error instanceof ApiError && error.code !== '' && error.message.trim() !== '') return error.message;
  return fallback;
}
