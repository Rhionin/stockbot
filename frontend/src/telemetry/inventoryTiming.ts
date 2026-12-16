// The Inventory page's "ready" span: from the start of the load (navigation
// start on a full page load) to rows built from fresh server data being
// painted. Its only attribute is a coarse item-count bucket, never contents.
import { msSinceLastApiCall } from '../api/client';
import { getActiveSpan, getRootSpan, spanToJSON, startInactiveSpan, withActiveSpan, type Span } from '@sentry/react';

export const READY_SPAN = 'inventory.ready';
export const FRESH_SPAN = 'inventory.fresh';
export const COUNT_ATTRIBUTE = 'inventory.item_count_bucket';
export const SOURCE_ATTRIBUTE = 'inventory.source';
export const RESUMED_ATTRIBUTE = 'page.resumed';
export const NETWORK_ATTRIBUTE = 'net.effectiveType';
export const IDLE_ATTRIBUTE = 'api.idle_bucket';

export type InventorySource = 'cached' | 'network';

const RESUME_WINDOW_MS = 30_000;
let lastResumeAt: number | null = null;
let hiddenOnce = false;

// A phone that wakes the page from the background pays for a new radio and
// connection; the tag lets Sentry separate that from a slow server.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenOnce = true;
    else if (hiddenOnce) lastResumeAt = performance.now();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) lastResumeAt = performance.now();
  });
}

export function idleBucket(ms: number | null): string {
  if (ms === null) return 'none';
  if (ms < 5_000) return '<5s';
  if (ms < 30_000) return '5-30s';
  if (ms < 120_000) return '30-120s';
  return '>120s';
}

function connectionType(): string | undefined {
  const connection = (navigator as Navigator & { connection?: { effectiveType?: unknown } }).connection;
  return typeof connection?.effectiveType === 'string' ? connection.effectiveType : undefined;
}

function contextAttributes(): Record<string, string | boolean> {
  const attributes: Record<string, string | boolean> = {
    [RESUMED_ATTRIBUTE]: lastResumeAt !== null && performance.now() - lastResumeAt < RESUME_WINDOW_MS,
    [IDLE_ATTRIBUTE]: idleBucket(msSinceLastApiCall()),
  };
  const effective = connectionType();
  if (effective !== undefined) attributes[NETWORK_ATTRIBUTE] = effective;
  return attributes;
}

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
  // cachedPainted ends the ready span when the saved copy is on screen.
  cachedPainted(itemCount: number): void;
  // painted ends the render span and the fresh mark, and the ready span if
  // the saved copy did not already.
  painted(itemCount: number): void;
  failed(): void;
}

export function startInventoryTiming(source: InventorySource = 'network'): InventoryTiming {
  const active = getActiveSpan();
  const root = active === undefined ? undefined : spanToJSON(getRootSpan(active));
  const loadStart = root !== undefined && attributeValue(root.attributes['sentry.op']) === 'pageload' ? root.start_timestamp : undefined;
  const ready = startInactiveSpan({
    name: READY_SPAN, op: 'ui.render', startTime: loadStart, onlyIfParent: true,
    attributes: { ...contextAttributes(), [SOURCE_ATTRIBUTE]: source },
  });
  // The fresh mark is when current server data is on screen. With a saved
  // copy it ends later than ready; without one it ends together with it.
  const fresh = startInactiveSpan({
    name: FRESH_SPAN, op: 'ui.render', startTime: loadStart, onlyIfParent: true,
    attributes: { [SOURCE_ATTRIBUTE]: source },
  });
  const work = source === 'cached' ? fresh : ready;
  const child = (name: string, startTime?: number): Span => startInactiveSpan({
    name, op: 'ui.render', parentSpan: work, startTime, onlyIfParent: true,
  });
  if (loadStart !== undefined) {
    child('inventory.boot', loadStart).end(nowSeconds());
  }
  const apiWait = child('inventory.api_wait');
  let render: Span | undefined;
  let done = false;
  let readyEnded = false;
  const endReady = (itemCount: number) => {
    if (readyEnded) return;
    readyEnded = true;
    ready.setAttribute(COUNT_ATTRIBUTE, itemCountBucket(itemCount));
    ready.end();
  };
  return {
    callApis: (run) => withActiveSpan(apiWait, run),
    dataArrived() {
      if (done || render !== undefined) return;
      apiWait.end();
      render = child('inventory.render');
    },
    cachedPainted(itemCount) {
      if (done) return;
      endReady(itemCount);
    },
    painted(itemCount) {
      if (done) return;
      done = true;
      render?.end();
      endReady(itemCount);
      fresh.setAttribute(COUNT_ATTRIBUTE, itemCountBucket(itemCount));
      fresh.end();
    },
    failed() {
      if (done) return;
      done = true;
      apiWait.end();
      fresh.setStatus({ code: 2, message: 'load_failed' });
      fresh.end();
      if (!readyEnded) {
        readyEnded = true;
        ready.setStatus({ code: 2, message: 'load_failed' });
        ready.end();
      }
    },
  };
}
