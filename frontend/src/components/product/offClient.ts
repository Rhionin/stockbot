import type { ExternalSource } from '@stockbot/shared/types';
import type { OffAccount } from './offAccount';
import { writeBase } from './databaseSites';
import { TOO_SMALL_TEXT } from './offPhoto';

const TIMEOUT_MS = 20_000;
const APP_NAME = 'Stockbot';

export type OffFailure = 'login' | 'too-small' | 'network' | 'timeout' | 'rejected';

const MESSAGES: Record<OffFailure, string> = {
  login: "That username or password didn't work.",
  'too-small': TOO_SMALL_TEXT,
  network: "Couldn't reach Open Food Facts. Try again.",
  timeout: 'Open Food Facts took too long to answer. Try again.',
  rejected: "Open Food Facts didn't accept that. Try again.",
};

/** A failure with fixed wording. It never carries the password or the server's text. */
export class OffError extends Error {
  readonly reason: OffFailure;
  constructor(reason: OffFailure) {
    super(MESSAGES[reason]);
    this.name = 'OffError';
    this.reason = reason;
  }
}

/** The wording to show for anything a call threw. */
export function offFailureText(failure: unknown): string {
  return failure instanceof OffError ? failure.message : MESSAGES.network;
}

async function post(url: string, body: FormData): Promise<Response> {
  try {
    // No credentials: the login travels only in the form body, never as cookies.
    return await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new OffError('timeout');
    }
    throw new OffError('network');
  }
}

function loginForm(account: OffAccount): FormData {
  const form = new FormData();
  form.append('user_id', account.userId);
  form.append('password', account.password);
  form.append('app_name', APP_NAME);
  return form;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await response.json();
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value.toLowerCase() : '');

/**
 * Checks the login without writing a product. Open Food Facts documents
 * `POST /cgi/session.pl` as its login endpoint (see "Authentication" in
 * https://openfoodfacts.github.io/openfoodfacts-server/api/): it answers 403
 * for a wrong user or password and 200 for a good login, and with no cookies
 * accepted here it stores nothing on either side.
 */
export async function verifyOffLogin(account: OffAccount, source: ExternalSource = 'openfoodfacts'): Promise<void> {
  const response = await post(`${writeBase(source)}/cgi/session.pl`, loginForm(account));
  if (response.status === 401 || response.status === 403) throw new OffError('login');
  if (!response.ok) throw new OffError('rejected');
}

/** Saves text fields (for example `product_name`, `brands`) on a product. */
export async function saveOffFields(
  account: OffAccount,
  barcode: string,
  fields: Record<string, string>,
  source: ExternalSource,
): Promise<void> {
  const form = loginForm(account);
  form.append('code', barcode);
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  const response = await post(`${writeBase(source)}/cgi/product_jqm2.pl`, form);
  if (response.status === 401 || response.status === 403) throw new OffError('login');
  const body = await readJson(response);
  if (!response.ok) throw new OffError('rejected');
  if (body['status'] === 1) return;
  const verbose = text(body['status_verbose']);
  if (verbose.includes('password') || verbose.includes('user')) throw new OffError('login');
  throw new OffError('rejected');
}

/** Uploads one photo for a slot such as `front`, `ingredients` or `nutrition`. */
export async function uploadOffPhoto(
  account: OffAccount,
  barcode: string,
  slot: string,
  blob: Blob,
  source: ExternalSource,
  lang = 'en',
): Promise<void> {
  const form = loginForm(account);
  form.append('code', barcode);
  form.append('imagefield', `${slot}_${lang}`);
  form.append(`imgupload_${slot}_${lang}`, blob, `${slot}.jpg`);
  const response = await post(`${writeBase(source)}/cgi/product_image_upload.pl`, form);
  if (response.status === 401 || response.status === 403) throw new OffError('login');
  const body = await readJson(response);
  if (!response.ok) throw new OffError('rejected');
  if (body['status'] === 'status ok' || body['status'] === 1) return;
  const error = text(body['error']);
  if (error.includes('too small')) throw new OffError('too-small');
  if (error.includes('password') || error.includes('user')) throw new OffError('login');
  throw new OffError('rejected');
}
