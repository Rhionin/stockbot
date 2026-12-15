// The Inventory page's "ready" span: from the start of the load (navigation
// start on a full page load) to rows built from fresh server data being
// painted. Its only attribute is a coarse item-count bucket, never contents.
import { getActiveSpan, getRootSpan, spanToJSON, startInactiveSpan, withActiveSpan, type Span } from '@sentry/react';

export const READY_SPAN = 'inventory.ready';
export const COUNT_ATTRIBUTE = 'inventory.item_count_bucket';

export function itemCountBucket(count: number): string {
  if (count <= 0) return '0';
  if (count <= 25) return '1-25';
  if (count <= 100) return '26-100';
  if (count <= 300) return '101-300';
  return '300+';
}

function attributeValue(raw: unknown): unknown {
  return typeof raw === 'object' && raw !== null && 'value' in raw ? raw.value : raw;
}

const nowSeconds = (): number => (performance.timeOrigin + performance.now()) / 1000;

export interface InventoryTiming {
  // callApis runs the page's requests inside the api_wait span so the
  // http.client spans they create nest under it.
  callApis<T>(run: () => Promise<T>): Promise<T>;
  // dataArrived ends api_wait and starts the render span.
  dataArrived(): void;
  // painted ends the render and ready spans.
  painted(itemCount: number): void;
  failed(): void;
}

export function startInventoryTiming(): InventoryTiming {
  const active = getActiveSpan();
  const root = active === undefined ? undefined : spanToJSON(getRootSpan(active));
  const loadStart = root !== undefined && attributeValue(root.attributes['sentry.op']) === 'pageload' ? root.start_timestamp : undefined;
  const ready = startInactiveSpan({
    name: READY_SPAN, op: 'ui.render', startTime: loadStart, onlyIfParent: true,
  });
  const child = (name: string, startTime?: number): Span => startInactiveSpan({
    name, op: 'ui.render', parentSpan: ready, startTime, onlyIfParent: true,
  });
  if (loadStart !== undefined) {
    child('inventory.boot', loadStart).end(nowSeconds());
  }
  const apiWait = child('inventory.api_wait');
  let render: Span | undefined;
  let done = false;
  return {
    callApis: (run) => withActiveSpan(apiWait, run),
    dataArrived() {
      if (done || render !== undefined) return;
      apiWait.end();
      render = child('inventory.render');
    },
    painted(itemCount) {
      if (done) return;
      done = true;
      render?.end();
      ready.setAttribute(COUNT_ATTRIBUTE, itemCountBucket(itemCount));
      ready.end();
    },
    failed() {
      if (done) return;
      done = true;
      apiWait.end();
      ready.setStatus({ code: 2, message: 'load_failed' });
      ready.end();
    },
  };
}
