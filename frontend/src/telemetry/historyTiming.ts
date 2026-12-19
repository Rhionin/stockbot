// The History page's "ready" span: from the start of the load to the first
// rows (saved or fresh) being painted, tagged with where those rows came from.
import { getActiveSpan, getRootSpan, spanToJSON, startInactiveSpan } from '@sentry/react';

export const HISTORY_READY_SPAN = 'history.ready';
export const HISTORY_SOURCE_ATTRIBUTE = 'history.source';

export type HistorySource = 'cached' | 'network';

export interface HistoryTiming {
  painted(): void;
  failed(): void;
}

export function startHistoryTiming(source: HistorySource): HistoryTiming {
  const active = getActiveSpan();
  const root = active === undefined ? undefined : spanToJSON(getRootSpan(active));
  const raw = root?.attributes['sentry.op'];
  const op = typeof raw === 'object' && raw !== null && 'value' in raw ? raw.value : raw;
  const span = startInactiveSpan({
    name: HISTORY_READY_SPAN, op: 'ui.render', onlyIfParent: true,
    startTime: op === 'pageload' ? root?.start_timestamp : undefined,
    attributes: { [HISTORY_SOURCE_ATTRIBUTE]: source },
  });
  let done = false;
  return {
    painted() {
      if (done) return;
      done = true;
      span.end();
    },
    failed() {
      if (done) return;
      done = true;
      span.setStatus({ code: 2, message: 'load_failed' });
      span.end();
    },
  };
}
