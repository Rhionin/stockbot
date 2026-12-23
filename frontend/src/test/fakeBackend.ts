/**
 * Shared fake API backend for Vitest.
 *
 * How to use it:
 *   const backend = installFakeBackend();            // stubs global fetch; undone by vi.unstubAllGlobals
 *   backend.scans([scan]);                            // typed from shared/contract.ts response types
 *   backend.on('GET', scansQuery('user-1', 'pending'), () => [scan]);   // untyped, for routes without a typed method
 *   backend.on('POST', scanCommitPath('scan-1'), jsonReply({ error: 'x', code: 'no_item' }, 409));
 *   backend.on('POST', BATCH_COMMIT_PATH, contractFixture('scan-batch-commit-partial').body);
 *
 * - A route is a string (matched on the path, query ignored unless the string has one),
 *   or a RegExp tested against path + query. Later routes win, so a test overrides a default.
 * - A handler is a body, a `Response` (see `jsonReply`), or a function of the request returning either.
 * - Defaults cover the empty queue screen (scanner config, empty scans, inventory, products).
 * - An unrouted request rejects with "Unexpected request", so a missing route fails loudly.
 * - Tests assert what the user sees; `backend.requests` exists for the body a route must receive.
 * - `contractFixture(name)` reads testdata/contract/<name>.json, so tests use the real server contract.
 * - Call it in the test (or beforeEach). vite.config.ts sets unstubGlobals, so fetch is restored after each test, so shuffled runs stay independent.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import {
  BATCH_COMMIT_PATH,
  SCANNER_CONFIG_PATH,
  SCANNER_MODE_PATH,
  SCANS_PATH,
  scanCommitPath,
  type BatchCommitResponse,
  type CommitScanResponse,
  type ScanListEntry,
  type SetScannerModeResponse,
} from '@stockbot/shared/contract';
import type { ScannerConfig } from '@stockbot/shared/types';

export type FakeMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface FakeRequest {
  method: FakeMethod;
  url: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  rawBody: string | undefined;
}

// A Response is sent as is; anything else is sent as a 200 JSON body. Use jsonReply(body, status) for other statuses.
type HandlerFn = (req: FakeRequest) => unknown;
type Matcher = string | RegExp;

interface Route {
  method: FakeMethod;
  match: Matcher;
  handler: unknown;
}

export interface ContractFixture<B = unknown> {
  status: number;
  note?: string;
  body: B;
}

const CONTRACT_DIR = resolve(import.meta.dirname, '../../../testdata/contract');

export function contractFixture<B = Record<string, unknown>>(name: string): ContractFixture<B> {
  return JSON.parse(readFileSync(resolve(CONTRACT_DIR, `${name}.json`), 'utf8')) as ContractFixture<B>;
}

export function jsonReply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const toResponse = (result: unknown): Response => (result instanceof Response ? result : jsonReply(result));

const matches = (route: Route, req: FakeRequest): boolean => {
  if (route.method !== req.method) return false;
  if (route.match instanceof RegExp) return route.match.test(req.url);
  const [path = '', query] = route.match.split('?');
  if (path !== req.path) return false;
  if (query === undefined) return true;
  const wanted = new URLSearchParams(query);
  return [...wanted].every(([k, v]) => req.query.get(k) === v);
};

// A reply typed from the shared contract: the body, a Response (for error statuses), or a function of the request.
// A body that drifts from the real response type fails `npm run typecheck`.
export type TypedReply<T> = T | Response | ((req: FakeRequest) => T | Response | Promise<T | Response>);

export interface FakeBackend {
  /** GET /api/scans (any query) */
  scans(reply: TypedReply<ScanListEntry[]>): FakeBackend;
  /** GET /api/scanner/config */
  scannerConfig(reply: TypedReply<ScannerConfig>): FakeBackend;
  /** POST /api/scanner/mode */
  scannerMode(reply: TypedReply<SetScannerModeResponse>): FakeBackend;
  /** POST /api/scans/batch-commit */
  batchCommit(reply: TypedReply<BatchCommitResponse>): FakeBackend;
  /** POST /api/scans/{id}/commit */
  scanCommit(id: string, reply: TypedReply<CommitScanResponse>): FakeBackend;
  on(method: FakeMethod, match: Matcher, handler: HandlerFn): FakeBackend;
  // eslint-disable-next-line @typescript-eslint/unified-signatures -- the function overload gives the handler's req its type
  on(method: FakeMethod, match: Matcher, reply: unknown): FakeBackend;
  requests: FakeRequest[];
}

export function installFakeBackend(): FakeBackend {
  const routes: Route[] = [];
  const requests: FakeRequest[] = [];
  const backend: FakeBackend = {
    requests,
    on(method: FakeMethod, match: Matcher, handler: unknown) {
      routes.unshift({ method, match, handler });
      return backend;
    },
    scans: (reply) => backend.on('GET', SCANS_PATH, reply),
    scannerConfig: (reply) => backend.on('GET', SCANNER_CONFIG_PATH, reply),
    scannerMode: (reply) => backend.on('POST', SCANNER_MODE_PATH, reply),
    batchCommit: (reply) => backend.on('POST', BATCH_COMMIT_PATH, reply),
    scanCommit: (id, reply) => backend.on('POST', scanCommitPath(id), reply),
  };

  backend
    .scans([])
    .scannerConfig({ stockInBarcode: 'STOCK_IN', stockOutBarcode: 'STOCK_OUT', currentMode: 'stock_out', connected: false })
    .scannerMode({ mode: 'stock_in' })
    .on('GET', '/api/inventory', [])
    .on('GET', '/api/products', [])
    .batchCommit({ updatedCount: 0 });

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = String(input);
    const parsed = new URL(raw, 'http://localhost');
    const text = typeof init?.body === 'string' ? init.body : undefined;
    const req: FakeRequest = {
      method: (init?.method ?? 'GET').toUpperCase() as FakeMethod,
      url: raw,
      path: parsed.pathname,
      query: parsed.searchParams,
      rawBody: text,
      body: text ? (JSON.parse(text) as unknown) : undefined,
    };
    requests.push(req);
    const route = routes.find((r) => matches(r, req));
    if (!route) return Promise.reject(new Error(`Unexpected request: ${req.method} ${raw}`));
    const result: unknown = typeof route.handler === 'function'
      ? (route.handler as HandlerFn)(req)
      : route.handler;
    return Promise.resolve(result).then(toResponse);
  });
  return backend;
}
