import { showToast } from '@stockbot/ui/primitives';
import type { ProductWriteResult } from '@stockbot/shared/types';

export const showShareNotice = (result: ProductWriteResult): void => {
  const detail = result.contribution?.detail;
  if (!detail) return;
  showToast({
    message: detail,
    color: result.contribution?.status === 'submitted' ? 'green' : 'yellow',
  });
};
