// The Android app shows this site in a WebView and adds a small bridge for
// what a WebView cannot do itself: notification permission, the Firebase
// device token, and showing a notification while the app is closed.
// Outside the app none of this exists and every function here says so.
import { parseReply, SHELL_EVENT, type PushReply, type PushRequest } from '@stockbot/shared/androidBridge';

export type ShellPushSupport = 'fcm' | 'none';

export interface ShellInfo {
  platform: 'android' | 'ios';
  push: ShellPushSupport;
}

export type { PushPermission as ShellPermission, PushReply as ShellReply } from '@stockbot/shared/androidBridge';
export type ShellRequest = PushRequest;
export { SHELL_EVENT };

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
  if (!isRecord(info) || (info['platform'] !== 'android' && info['platform'] !== 'ios')) return null;
  if (typeof shell.ReactNativeWebView?.postMessage !== 'function') return null;
  return { platform: info['platform'], push: info['push'] === 'fcm' ? 'fcm' : 'none' };
}

export function shellPushAvailable(): boolean {
  return shellInfo()?.push === 'fcm';
}

// askShell sends one request and resolves with the app's reply. It resolves
// with null when there is no app, or when it does not answer in time.
export function askShell(request: ShellRequest, timeoutMs = REPLY_TIMEOUT_MS): Promise<PushReply | null> {
  const post = shellWindow().ReactNativeWebView?.postMessage;
  if (shellInfo() === null || post === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (reply: PushReply | null) => {
      window.clearTimeout(timer);
      window.removeEventListener(SHELL_EVENT, onReply);
      resolve(reply);
    };
    const onReply = (event: Event) => {
      const reply = parseReply((event as CustomEvent<unknown>).detail);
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
