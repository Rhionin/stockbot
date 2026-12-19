// Page and app timing through Sentry. The page asks the server for its DSN
// (GET /api/client-config) so nothing secret is built in, and sends through
// the same-origin tunnel (which forwards transactions, so spans are not streamed) so the CSP keeps connect-src 'self'. An empty DSN
// means the SDK is never initialised and the page makes no Sentry calls.
import * as Sentry from '@sentry/react';
import type { BrowserOptions } from '@sentry/react';
import type { Event, EventHint, Breadcrumb, TransactionEvent } from '@sentry/core';
import { useEffect } from 'react';
import { createRoutesFromChildren, matchRoutes, useLocation, useNavigationType } from 'react-router-dom';
import { shellInfo } from '../native/shell';

export interface BrowserSentryConfig {
  dsn: string;
  environment: string;
  tracesSampleRate: number;
}

export const SENTRY_TUNNEL_PATH = '/api/sentry-tunnel';
export const CLIENT_CONFIG_PATH = '/api/client-config';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseClientConfig(body: unknown): BrowserSentryConfig | null {
  if (!isRecord(body) || !isRecord(body['sentry'])) return null;
  const sentry = body['sentry'];
  const dsn = typeof sentry['dsn'] === 'string' ? sentry['dsn'].trim() : '';
  if (dsn === '') return null;
  const rate = typeof sentry['tracesSampleRate'] === 'number' ? sentry['tracesSampleRate'] : 0;
  return {
    dsn,
    environment: typeof sentry['environment'] === 'string' ? sentry['environment'] : '',
    tracesSampleRate: Math.min(1, Math.max(0, rate)),
  };
}

export async function fetchClientConfig(fetchFn: typeof fetch = fetch): Promise<BrowserSentryConfig | null> {
  try {
    const res = await fetchFn(CLIENT_CONFIG_PATH, { credentials: 'same-origin' });
    if (!res.ok) return null;
    return parseClientConfig(await res.json());
  } catch {
    return null;
  }
}

const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f-]{20,}|\d{5,})$/i;

// scrubUrl drops the query string and fragment, and replaces long ids and
// numeric barcodes in the path, so a span never names an item.
export function scrubUrl(raw: string): string {
  const cut = raw.search(/[?#]/);
  const base = cut === -1 ? raw : raw.slice(0, cut);
  return base.split('/').map((segment) => (ID_SEGMENT.test(segment) ? ':id' : segment)).join('/');
}

function scrubText(raw: string): string {
  return raw.replace(/(?:https?:\/\/[^\s/]+)?\/[^\s?#]*(?:[?#]\S*)?/g, (match) => scrubUrl(match));
}

function scrubRecord(data: Record<string, unknown> | undefined): void {
  if (data === undefined) return;
  for (const key of Object.keys(data)) {
    const value = data[key];
    if (key === 'http.query' || key === 'http.fragment' || key === 'url.query' || key === 'url.fragment') {
      Reflect.deleteProperty(data, key);
    } else if (typeof value === 'string' && (key === 'url' || key === 'http.url' || key === 'url.full' || key === 'server.address' || key === 'url.path')) {
      data[key] = scrubUrl(value);
    }
  }
}

function resourceEntries(): PerformanceResourceTiming[] {
  if (typeof performance.getEntriesByType !== 'function') return [];
  return performance.getEntriesByType('resource') as PerformanceResourceTiming[];
}

function spanUrl(data: Record<string, unknown> | undefined): string | undefined {
  const raw = data?.['url'] ?? data?.['http.url'] ?? data?.['url.full'];
  return typeof raw === 'string' ? raw : undefined;
}

// addServerTiming sets server.app_ms (the server's Server-Timing app entry)
// and net.outside_app_ms (time between sending the request and the first
// response byte that the app does not account for) on /api/ http.client
// spans. Spans with no matching resource entry are left alone.
export function addServerTiming(event: TransactionEvent, entries: PerformanceResourceTiming[] = resourceEntries()): void {
  if (entries.length === 0) return;
  for (const span of event.spans ?? []) {
    if (span.op !== 'http.client') continue;
    const data = span.data;
    const raw = spanUrl(data);
    if (raw === undefined) continue;
    let absolute: string;
    try {
      absolute = new URL(raw, window.location.origin).href;
    } catch {
      continue;
    }
    if (!new URL(absolute).pathname.startsWith('/api/')) continue;
    const spanStartMs = span.start_timestamp * 1000;
    const origin = performance.timeOrigin;
    let best: PerformanceResourceTiming | undefined;
    let bestGap = Infinity;
    for (const entry of entries) {
      if (entry.name !== absolute) continue;
      const gap = Math.abs(origin + entry.startTime - spanStartMs);
      if (gap < bestGap) {
        best = entry;
        bestGap = gap;
      }
    }
    const app = best?.serverTiming.find((t) => t.name === 'app');
    if (best === undefined || app === undefined) continue;
    if (best.requestStart <= 0 || best.responseStart < best.requestStart) continue;
    span.data['server.app_ms'] = app.duration;
    span.data['net.outside_app_ms'] = best.responseStart - best.requestStart - app.duration;
  }
}

export function scrubTransaction<E extends Event>(event: E): E {
  delete event.user;
  delete event.request;
  event.extra = undefined;
  if (event.transaction !== undefined) event.transaction = scrubUrl(event.transaction);
  for (const span of event.spans ?? []) {
    if (span.description !== undefined) span.description = scrubText(span.description);
    scrubRecord(span.data);
  }
  scrubRecord(event.contexts?.['trace']?.data);
  return event;
}

function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === 'console' || crumb.category?.startsWith('ui.') === true) return null;
  scrubRecord(crumb.data);
  if (crumb.data?.['to'] !== undefined && typeof crumb.data['to'] === 'string') crumb.data['to'] = scrubUrl(crumb.data['to']);
  if (crumb.data?.['from'] !== undefined && typeof crumb.data['from'] === 'string') crumb.data['from'] = scrubUrl(crumb.data['from']);
  return crumb;
}

export function clientTag(): 'android-webview' | 'web' {
  return shellInfo() === null ? 'web' : 'android-webview';
}

export interface StartOptions {
  transport?: BrowserOptions['transport'];
}

let started = false;

// startBrowserSentry initialises the SDK once. Errors are not reported from
// the page: this is for timing, and an error message can carry household text.
export function startBrowserSentry(config: BrowserSentryConfig | null, options: StartOptions = {}): boolean {
  if (config === null || config.dsn === '' || started) return false;
  started = true;
  Sentry.init({
    dsn: config.dsn,
    environment: config.environment === '' ? undefined : config.environment,
    tunnel: SENTRY_TUNNEL_PATH,
    traceLifecycle: 'static',
    tracesSampleRate: config.tracesSampleRate,
    tracePropagationTargets: [/^\/api\//],
    propagateTraceparent: true,
    allowUrls: [window.location.origin],
    integrations: [
      Sentry.reactRouterBrowserTracingIntegration({
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
        enableHTTPTimings: true,
      }),
    ],
    initialScope: { tags: { client: clientTag() } },
    beforeSend: (_event: Event, _hint: EventHint) => null,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- the tunnel forwards transactions, not streamed spans, so the lifecycle is 'static' and this is the hook that runs
    beforeSendTransaction: (event: TransactionEvent) => {
      addServerTiming(event);
      return scrubTransaction(event);
    },
    beforeBreadcrumb: scrubBreadcrumb,
    ...(options.transport === undefined ? {} : { transport: options.transport }),
  });
  return true;
}

export async function initBrowserSentry(fetchFn: typeof fetch = fetch): Promise<boolean> {
  return startBrowserSentry(await fetchClientConfig(fetchFn));
}

// The config route needs a session, so the first call on a signed-out page
// finds no DSN. SignedInApp calls this again once a session exists.
export function BrowserSentryStarter(): null {
  useEffect(() => {
    void initBrowserSentry();
  }, []);
  return null;
}

export async function resetBrowserSentryForTest(): Promise<void> {
  started = false;
  await Sentry.close();
}

export const SentryRoutes = Sentry.wrapReactRouterRouting;
