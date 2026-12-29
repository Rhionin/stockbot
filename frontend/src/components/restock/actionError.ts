import { inlineFailure, OFFLINE_SENTENCE, UnreachableError } from '@stockbot/shared/contract';

/** The sentence shown beside the control that failed; offline uses the shared sentence. */
export function actionFailure(error: unknown, fallback: string): string {
  if (error instanceof UnreachableError) return OFFLINE_SENTENCE;
  return inlineFailure(error, fallback) ?? fallback;
}
