// The Android app shows this site in a WebView and adds a small bridge for
// what a WebView cannot do itself: notification permission, the Firebase
// device token, and showing a notification while the app is closed.
// Outside the app none of this exists and every function here says so.

export type ShellPushSupport = 'fcm' | 'none';

export interface ShellInfo {
  platform: 'android';
  push: ShellPushSupport;
}

export type ShellPermission = 'granted' | 'denied' | 'default';
export type ShellPushError = 'denied' | 'unavailable' | 'failed';

export type ShellReply =
  | { type: 'push.token'; token: string }
  | { type: 'push.error'; reason: ShellPushError }
  | { type: 'push.permission'; value: ShellPermission };

export type ShellRequest = 'push.enable' | 'push.disable' | 'push.status';

export const SHELL_EVENT = 'stockbot-shell';
const REPLY_TIMEOUT_MS = 10_000;

interface ShellWindow {
  StockbotShell?: unknown;
  ReactNativeWebView?: { postMessage?: (message: string) => void };
}

const shellWindow = (): ShellWindow => window as unknown as ShellWindow;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// shellInfo is null in a browser. A page that merely defines
// window.StockbotShell without the WebView bridge is not the app.
export function shellInfo(): ShellInfo | null {
  const shell = shellWindow();
  const info = shell.StockbotShell;
  if (!isRecord(info) || info['platform'] !== 'android') return null;
  if (typeof shell.ReactNativeWebView?.postMessage !== 'function') return null;
  return { platform: 'android', push: info['push'] === 'fcm' ? 'fcm' : 'none' };
}

export function shellPushAvailable(): boolean {
  return shellInfo()?.push === 'fcm';
}

export function parseShellReply(detail: unknown): ShellReply | null {
  if (!isRecord(detail)) return null;
  switch (detail['type']) {
    case 'push.token':
      return typeof detail['token'] === 'string' && detail['token'] !== ''
        ? { type: 'push.token', token: detail['token'] }
        : null;
    case 'push.error': {
      const reason = detail['reason'];
      return reason === 'denied' || reason === 'unavailable' || reason === 'failed'
        ? { type: 'push.error', reason }
        : null;
    }
    case 'push.permission': {
      const value = detail['value'];
      return value === 'granted' || value === 'denied' || value === 'default'
        ? { type: 'push.permission', value }
        : null;
    }
    default:
      return null;
  }
}

// askShell sends one request and resolves with the app's reply. It resolves
// with null when there is no app, or when it does not answer in time.
export function askShell(request: ShellRequest, timeoutMs = REPLY_TIMEOUT_MS): Promise<ShellReply | null> {
  const post = shellWindow().ReactNativeWebView?.postMessage;
  if (shellInfo() === null || post === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (reply: ShellReply | null) => {
      window.clearTimeout(timer);
      window.removeEventListener(SHELL_EVENT, onReply);
      resolve(reply);
    };
    const onReply = (event: Event) => {
      const reply = parseShellReply((event as CustomEvent<unknown>).detail);
      if (reply !== null) done(reply);
    };
    const timer = window.setTimeout(() => done(null), timeoutMs);
    window.addEventListener(SHELL_EVENT, onReply);
    post.call(shellWindow().ReactNativeWebView, JSON.stringify({ type: request }));
  });
}

// onShellTokenChanged runs when Firebase hands the app a new device token.
export function onShellTokenChanged(listener: (token: string) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (isRecord(detail) && detail['type'] === 'push.token-changed' && typeof detail['token'] === 'string') {
      listener(detail['token']);
    }
  };
  window.addEventListener(SHELL_EVENT, handler);
  return () => window.removeEventListener(SHELL_EVENT, handler);
}
