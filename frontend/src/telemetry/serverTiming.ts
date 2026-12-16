// Splits an /api/ request's wait into time the app spent (the Server-Timing
// header) and time outside it (network, tunnel, proxy), from the browser's
// resource timing. Only two numbers go on the span; no URL or header text.
import { spanToJSON, type Span } from '@sentry/react';

export const APP_MS_ATTRIBUTE = 'server.app_ms';
export const OUTSIDE_MS_ATTRIBUTE = 'net.outside_app_ms';

export interface ResourceTimingEntry {
  requestStart: number;
  responseStart: number;
  serverTiming?: readonly { name: string; duration: number }[];
}

export function serverTimingNumbers(entry: ResourceTimingEntry): { appMs: number; outsideMs: number } | null {
  const app = entry.serverTiming?.find((timing) => timing.name === 'app');
  if (app === undefined || !Number.isFinite(app.duration)) return null;
  if (entry.requestStart <= 0 || entry.responseStart < entry.requestStart) return null;
  const waitMs = entry.responseStart - entry.requestStart;
  return { appMs: Math.round(app.duration), outsideMs: Math.max(0, Math.round(waitMs - app.duration)) };
}

function spanPath(span: Span): string | undefined {
  const attributes = spanToJSON(span).attributes;
  const raw = [attributes['http.url'], attributes['url'], attributes['url.full']]
    .map((value) => (typeof value === 'object' && value !== null && 'value' in value ? value.value : value))
    .find((value) => typeof value === 'string');
  if (typeof raw !== 'string') return undefined;
  try {
    return new URL(raw, window.location.href).href;
  } catch {
    return undefined;
  }
}

// annotateServerTiming is the onRequestSpanEnd hook. A request whose
// resource entry is not out yet, or whose response had no app timing, is left
// as it is.
export function annotateServerTiming(
  span: Span,
  entriesFor: (url: string) => readonly ResourceTimingEntry[] = (url) =>
    performance.getEntriesByName(url, 'resource') as unknown as PerformanceResourceTiming[],
): void {
  const url = spanPath(span);
  if (url === undefined || !new URL(url).pathname.startsWith('/api/')) return;
  const entry = entriesFor(url).at(-1);
  if (entry === undefined) return;
  const numbers = serverTimingNumbers(entry);
  if (numbers === null) return;
  span.setAttribute(APP_MS_ATTRIBUTE, numbers.appMs);
  span.setAttribute(OUTSIDE_MS_ATTRIBUTE, numbers.outsideMs);
}
