import { vi } from 'vitest';
/**
 * The scan queue loads with one request, GET /api/scans with no status, and
 * the server answers with every open scan: pending, flagged and QR.
 *
 * Older queue tests describe the server one status at a time (a reply for
 * `status=pending`, another for `status=flagged`). withOpenQueue wraps such a
 * fetch stub: it answers the open-queue request the way the server does, by
 * joining the three per-status replies, so those fixtures keep describing the
 * same server. Any other request goes to the stub unchanged.
 */
const openStatuses = ['pending', 'flagged', 'qr'] as const;

type FetchStub = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isOpenQueueRequest(raw: string, init?: RequestInit): boolean {
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') return false;
  const url = new URL(raw, 'http://localhost');
  if (url.pathname !== '/api/scans') return false;
  return !url.searchParams.has('status') && !url.searchParams.has('since') && !url.searchParams.has('before');
}

export function withOpenQueue(stub: FetchStub): FetchStub {
  return async (input, init) => {
    const raw = String(input);
    if (!isOpenQueueRequest(raw, init)) return stub(input, init);
    const joiner = raw.includes('?') ? '&' : '?';
    const replies = await Promise.all(openStatuses.map((status) => stub(`${raw}${joiner}status=${status}`, init)));
    const failed = replies.find((reply) => !reply.ok);
    if (failed) return failed;
    const lists = await Promise.all(replies.map((reply) => reply.json() as Promise<Array<{ id: string }>>));
    const seen = new Set<string>();
    const open = lists.flat().filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    });
    return new Response(JSON.stringify(open), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

/** Stubs global fetch with a per-status queue stub, answered as withOpenQueue says. */
export function stubQueueFetch(stub: (input: RequestInfo | URL, init?: RequestInit) => unknown): void {
  vi.stubGlobal('fetch', withOpenQueue((input, init) => Promise.resolve(stub(input, init)) as Promise<Response>));
}
