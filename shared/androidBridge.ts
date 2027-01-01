// The wire between the web app and the Android app that hosts it in a
// WebView. The page sends one of three requests; the app answers with an
// event on the page. Both sides import this file, so the message names, the
// replies and the rules for what a notification may open live in one place.
// Nothing here touches the DOM or React Native: it is plain data handling.

export type PushRequest = 'push.enable' | 'push.disable' | 'push.status';

export type PushPermission = 'granted' | 'denied' | 'default';
export type PushErrorReason = 'denied' | 'unavailable' | 'failed';

export type PushReply =
  | { type: 'push.token'; token: string }
  | { type: 'push.token-changed'; token: string }
  | { type: 'push.error'; reason: PushErrorReason }
  | { type: 'push.permission'; value: PushPermission };

/** The Android notification channel scan alerts use. The server names the same one. */
export const CHANNEL_ID = 'scan-alerts';
/** The page event the app dispatches its replies on. */
export const SHELL_EVENT = 'stockbot-shell';

const requests: readonly string[] = ['push.enable', 'push.disable', 'push.status'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isRequest(value: unknown): value is PushRequest {
  return typeof value === 'string' && requests.includes(value);
}

/** parseRequest reads a message from the page. Anything but the three requests is ignored. */
export function parseRequest(raw: string): PushRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const type = value['type'];
  return isRequest(type) ? type : null;
}

/** parseReply reads the detail of a shell event. A reply that is not well formed is dropped. */
export function parseReply(detail: unknown): PushReply | null {
  if (!isRecord(detail)) return null;
  const type = detail['type'];
  const token = detail['token'];
  if ((type === 'push.token' || type === 'push.token-changed') && typeof token === 'string' && token !== '') {
    return { type, token };
  }
  const reason = detail['reason'];
  if (type === 'push.error' && (reason === 'denied' || reason === 'unavailable' || reason === 'failed')) {
    return { type, reason };
  }
  const value = detail['value'];
  if (type === 'push.permission' && (value === 'granted' || value === 'denied' || value === 'default')) {
    return { type, value };
  }
  return null;
}

/**
 * replyAnswers is true when reply can be the app's answer to request. The
 * reply carries no request id, so this is how the page keeps one request from
 * taking another's reply. push.token-changed is never an answer: the app sends
 * it on its own when Firebase rotates the token. Any request can fail with
 * push.error (the app says so when push is unavailable).
 */
export function replyAnswers(request: PushRequest, reply: PushReply): boolean {
  switch (reply.type) {
    case 'push.token-changed':
      return false;
    case 'push.error':
      return true;
    case 'push.permission':
      return request === 'push.status';
    case 'push.token':
      return request !== 'push.status';
  }
}

/** trustedPage is true only for the Stockbot site, judged by origin and not by prefix. */
export function trustedPage(pageUrl: string, appUrl: string): boolean {
  try {
    return new URL(pageUrl).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

/**
 * alertTarget turns the url a notification carries into an address inside the
 * app, or null. A scan alert carries a path such as /?scanAlert=stock_in.
 * Anything that points at another site is dropped, so a notification cannot
 * send the WebView somewhere else.
 */
export function alertTarget(raw: unknown, appUrl: string): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const base = new URL(appUrl);
    const target = new URL(raw.trim(), base);
    return target.origin === base.origin ? target.toString() : null;
  } catch {
    return null;
  }
}

/**
 * responseUrl finds the address a tapped notification carries. Firebase puts
 * the data map on the message; where expo-notifications exposes it depends on
 * whether the app was running, so both places are read.
 */
export function responseUrl(response: unknown): unknown {
  if (!isRecord(response) || !isRecord(response['notification'])) return undefined;
  const request = response['notification']['request'];
  if (!isRecord(request)) return undefined;
  const content = request['content'];
  const fromContent = isRecord(content) && isRecord(content['data']) ? content['data']['url'] : undefined;
  if (fromContent !== undefined) return fromContent;
  const trigger = request['trigger'];
  const message = isRecord(trigger) ? trigger['remoteMessage'] : undefined;
  return isRecord(message) && isRecord(message['data']) ? message['data']['url'] : undefined;
}

/** bridgeScript runs before the page loads and tells it what this app can do. */
export function bridgeScript(push: 'fcm' | 'none', version: string, platform: string = 'android'): string {
  const known = platform === 'ios' ? 'ios' : 'android';
  return `window.StockbotShell = ${JSON.stringify({ platform: known, push, version })}; true;`;
}

/** replyScript delivers a reply to the page as an event. The reply is JSON, never spliced in as code. */
export function replyScript(reply: PushReply): string {
  return `window.dispatchEvent(new CustomEvent(${JSON.stringify(SHELL_EVENT)}, { detail: ${JSON.stringify(reply)} })); true;`;
}
