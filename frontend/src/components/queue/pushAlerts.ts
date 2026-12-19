import { deleteAppPushToken, deletePushSubscription, getVapidPublicKey, savePushSubscription } from '../../api/client';
import { askShell, shellPushAvailable } from '../../native/shell';
import { inlineFailure } from '@stockbot/shared/contract';
import { report } from '../../telemetry/client';
import type { ScanDirection } from '@stockbot/shared/types';

const preferenceKey = 'pantry-scan-alerts';
const deviceKey = 'pantry-push-device';
// The endpoint (web) or device token (shell) this device last saved on the
// server, so a reload that finds the same one has nothing to register.
const registeredKey = 'pantry-push-registered';
// One household, the same id the scan queue uses. The device id lives in this
// origin's storage, so a later subscribe from this browser replaces its older
// endpoints. A new hostname starts a new id; the server drops the previous host.
const pushUserId = 'user-1';

// Reasons ensurePushSubscription can name. Anything else is a precondition
// (permission, or this device has alerts turned off), not a failed subscribe.
export type PushSubscribeFailure =
  | 'no-push'
  | 'register-failed'
  | 'empty-vapid'
  | 'subscribe-rejected'
  | 'save-failed';

export type PushSubscribeResult =
  | { ok: true }
  | { ok: false; reason: PushSubscribeFailure | 'unavailable' | 'denied' | 'not-granted' };

const failureReasons = new Set<PushSubscribeFailure>([
  'no-push',
  'register-failed',
  'empty-vapid',
  'subscribe-rejected',
  'save-failed',
]);

export function isPushSubscribeFailure(reason: string): reason is PushSubscribeFailure {
  return failureReasons.has(reason as PushSubscribeFailure);
}

let background = false;
const listeners = new Set<(on: boolean) => void>();

export function backgroundAlertsEnabled(): boolean {
  return background;
}

export function setBackgroundAlerts(on: boolean): void {
  background = on;
  for (const listener of listeners) listener(on);
}

export function onBackgroundAlerts(listener: (on: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function scanAlertsPreferred(): boolean {
  try {
    const stored = localStorage.getItem(preferenceKey);
    if (stored === 'on') return true;
    if (stored === 'off') return false;
  } catch {
    return shellPushAvailable();
  }
  // The Android app has no browser prompt to click, so alerts start on and
  // the first launch asks Android for permission. Only the switch turns them
  // off, or a denied prompt, and both are stored so this default stops.
  if (shellPushAvailable()) return true;
  // The old notify button was the only way permission became granted.
  // Keep that device on, or a reload would drop alerts the person already allowed.
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    writeScanAlertPreference(true);
    return true;
  }
  return false;
}

export function writeScanAlertPreference(on: boolean): void {
  try {
    localStorage.setItem(preferenceKey, on ? 'on' : 'off');
  } catch {
    // A private window can refuse storage. The switch still reflects this visit.
  }
}

export function directionFromAlertURL(url: string): ScanDirection | null {
  try {
    const value = new URL(url, window.location.origin).searchParams.get('scanAlert');
    if (value === 'stock_in' || value === 'stock_out') return value;
  } catch {
    return null;
  }
  return null;
}

function pushDeviceId(): string {
  try {
    const existing = localStorage.getItem(deviceKey)?.trim() ?? '';
    if (existing !== '') return existing;
    const created = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `device-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(deviceKey, created);
    return created;
  } catch {
    return '';
  }
}

function storedRegistration(): string {
  try {
    return localStorage.getItem(registeredKey) ?? '';
  } catch {
    return '';
  }
}

function rememberRegistration(value: string): void {
  try {
    localStorage.setItem(registeredKey, value);
  } catch {
    // Without storage the next load registers again, which is harmless.
  }
}

function forgetRegistration(): void {
  try {
    localStorage.removeItem(registeredKey);
  } catch {
    // Nothing stored to clear.
  }
}

function applicationServerKey(publicKey: string): BufferSource {
  const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
  const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes;
}

function reportPushFailure(reason: PushSubscribeFailure, error?: unknown): void {
  const detail = (inlineFailure(error, '') ?? '').trim();
  const message = detail === ''
    ? `push subscription failed: ${reason}`
    : `push subscription failed: ${reason}: ${detail}`;
  console.warn(message);
  report({ kind: 'js_error', message });
}

function fail(reason: PushSubscribeFailure, error?: unknown): PushSubscribeResult {
  setBackgroundAlerts(false);
  reportPushFailure(reason, error);
  return { ok: false, reason };
}

function stopped(reason: 'unavailable' | 'denied' | 'not-granted'): PushSubscribeResult {
  setBackgroundAlerts(false);
  return { ok: false, reason };
}

// releasePushSubscription removes this browser's push endpoint from the
// browser and from the server. A missing subscription is success.
export async function releasePushSubscription(): Promise<PushSubscribeFailure | null> {
  forgetRegistration();
  if (shellPushAvailable()) return releaseShellPush();
  if (!('serviceWorker' in navigator)) return null;
  let registration: ServiceWorkerRegistration | undefined;
  try {
    registration = await navigator.serviceWorker.getRegistration('/');
  } catch (error) {
    reportPushFailure('no-push', error);
    return 'no-push';
  }
  let subscription: PushSubscription | null;
  try {
    subscription = (await registration?.pushManager.getSubscription()) ?? null;
  } catch (error) {
    reportPushFailure('subscribe-rejected', error);
    return 'subscribe-rejected';
  }
  if (!subscription) return null;
  const endpoint = subscription.endpoint;
  try {
    await subscription.unsubscribe();
  } catch {
    // The server row is what would keep sending. Drop that even if the
    // browser already forgot the subscription.
  }
  if (endpoint === '') return null;
  try {
    await deletePushSubscription(endpoint);
  } catch (error) {
    reportPushFailure('save-failed', error);
    return 'save-failed';
  }
  return null;
}

// The Android app has no service worker push. Its shell holds the Firebase
// device token, and this page stores it the same way a browser stores its
// endpoint, so the account and household rules are the same.
async function releaseShellPush(): Promise<PushSubscribeFailure | null> {
  const reply = await askShell('push.disable');
  if (reply?.type !== 'push.token') return null;
  try {
    await deleteAppPushToken(reply.token);
  } catch (error) {
    reportPushFailure('save-failed', error);
    return 'save-failed';
  }
  return null;
}

async function shellCanReceive(): Promise<PushSubscribeResult | null> {
  let key: { publicKey: string; fcm?: boolean };
  try {
    key = await getVapidPublicKey();
  } catch (error) {
    return fail('empty-vapid', error);
  }
  return key.fcm === true ? null : fail('empty-vapid');
}

async function ensureShellPush(): Promise<PushSubscribeResult> {
  // A stored token means this pantry already sent to the app, so a load only
  // asks the app for its token. The check runs first otherwise, so an app the
  // pantry cannot send to is never asked.
  const checked = storedRegistration() === '';
  if (checked) {
    const refused = await shellCanReceive();
    if (refused !== null) return refused;
  }
  const reply = await askShell('push.enable');
  if (reply === null) return fail('no-push');
  if (reply.type === 'push.error') {
    if (reply.reason === 'denied') {
      writeScanAlertPreference(false);
      return stopped('denied');
    }
    return fail(reply.reason === 'unavailable' ? 'no-push' : 'subscribe-rejected');
  }
  if (reply.type !== 'push.token') return fail('subscribe-rejected');
  if (reply.token !== '' && reply.token === storedRegistration()) {
    setBackgroundAlerts(true);
    return { ok: true };
  }
  if (!checked) {
    const refused = await shellCanReceive();
    if (refused !== null) return refused;
  }
  try {
    await savePushSubscription({
      kind: 'fcm',
      token: reply.token,
      userId: pushUserId,
      deviceId: pushDeviceId(),
    });
  } catch (error) {
    return fail('save-failed', error);
  }
  if (!scanAlertsPreferred()) {
    setBackgroundAlerts(false);
    await releasePushSubscription();
    return stopped('not-granted');
  }
  rememberRegistration(reply.token);
  setBackgroundAlerts(true);
  return { ok: true };
}

export async function disableScanAlerts(): Promise<PushSubscribeFailure | null> {
  writeScanAlertPreference(false);
  setBackgroundAlerts(false);
  return releasePushSubscription();
}

// ensurePushSubscription registers /sw.js and stores the browser's push
// endpoint. It does not ask for permission. Call it after this device has
// scan alerts on and notification permission is already granted.
export function ensurePushSubscription(): Promise<PushSubscribeResult> {
  inflight ??= ensureOnce().finally(() => {
    inflight = null;
  });
  return inflight;
}

let inflight: Promise<PushSubscribeResult> | null = null;

async function ensureOnce(): Promise<PushSubscribeResult> {
  if (!scanAlertsPreferred()) return stopped('not-granted');
  if (shellPushAvailable()) return ensureShellPush();
  if (typeof Notification === 'undefined') return stopped('unavailable');
  if (Notification.permission === 'denied') {
    void releasePushSubscription();
    return stopped('denied');
  }
  if (Notification.permission !== 'granted') return stopped('not-granted');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return fail('no-push');
  }

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
  } catch (error) {
    return fail('register-failed', error);
  }

  let ready: ServiceWorkerRegistration;
  try {
    ready = await navigator.serviceWorker.ready;
  } catch (error) {
    return fail('no-push', error);
  }

  const pushManager = ready.pushManager ?? registration.pushManager;
  if (!pushManager) return fail('no-push');

  let subscription: PushSubscription | null;
  try {
    subscription = await pushManager.getSubscription();
  } catch (error) {
    return fail('subscribe-rejected', error);
  }

  if (subscription === null) {
    let key: { publicKey: string };
    try {
      key = await getVapidPublicKey();
    } catch (error) {
      return fail('empty-vapid', error);
    }
    if (key.publicKey.trim() === '') return fail('empty-vapid');
    let applicationKey: BufferSource;
    try {
      applicationKey = applicationServerKey(key.publicKey);
    } catch (error) {
      return fail('empty-vapid', error);
    }
    try {
      // Chrome rejects userVisibleOnly: false. A push that displays nothing
      // can be replaced by a generic "site updated in the background" notice
      // and, after repeated silent pushes, dropped. The service worker still
      // calls showNotification unless a Stockbot window is already visible,
      // which Chrome counts as the user-visible result.
      subscription = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationKey,
      });
    } catch (error) {
      return fail('subscribe-rejected', error);
    }
  }

  if (!scanAlertsPreferred()) {
    setBackgroundAlerts(false);
    await releasePushSubscription();
    return stopped('not-granted');
  }

  const body = subscription.toJSON();
  if (body.endpoint && body.endpoint === storedRegistration()) {
    setBackgroundAlerts(true);
    return { ok: true };
  }
  const p256dh = body.keys?.['p256dh'];
  const auth = body.keys?.['auth'];
  if (!body.endpoint || !p256dh || !auth) {
    return fail('subscribe-rejected');
  }
  try {
    await savePushSubscription({
      endpoint: body.endpoint,
      keys: { p256dh, auth },
      userId: pushUserId,
      deviceId: pushDeviceId(),
    });
  } catch (error) {
    return fail('save-failed', error);
  }
  if (!scanAlertsPreferred()) {
    setBackgroundAlerts(false);
    await releasePushSubscription();
    return stopped('not-granted');
  }
  rememberRegistration(body.endpoint);
  setBackgroundAlerts(true);
  return { ok: true };
}
