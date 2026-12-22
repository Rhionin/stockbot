import { Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { CHANNEL_ID, type PushReply, type PushRequest } from '@stockbot/shared/androidBridge'

// app.config.js sets this when google-services.json was present at build
// time. Without it Firebase is not part of the app and cannot hand out a token.
// iOS never pushes until an APNs key exists (ADR-007).
export const pushEnabled =
  Platform.OS !== 'ios' &&
  (Constants.expoConfig?.extra as { pushEnabled?: unknown } | undefined)?.pushEnabled === true)

export const appVersion = Constants.expoConfig?.version ?? ''

// Call once at startup. A scan alert is already on the screen when the app
// is open, so a foreground message shows nothing. In the background, or after
// the app is closed, Android shows the notification message itself.
export function setUpNotifications(): void {
  if (!pushEnabled) return
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
  })
  void Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Scan alerts',
    description: 'Scans that are waiting for you to confirm',
    importance: Notifications.AndroidImportance.HIGH,
  })
}

async function permission(): Promise<'granted' | 'denied' | 'default'> {
  const status = await Notifications.getPermissionsAsync()
  if (status.granted) return 'granted'
  return status.status === Notifications.PermissionStatus.UNDETERMINED ? 'default' : 'denied'
}

async function deviceToken(): Promise<string | null> {
  const token = await Notifications.getDevicePushTokenAsync()
  return typeof token.data === 'string' && token.data !== '' ? token.data : null
}

// answer does what the page asked and returns what to tell it. It never
// throws: a failure is a reply the page can show.
export async function answer(request: PushRequest): Promise<PushReply> {
  if (!pushEnabled) return { type: 'push.error', reason: 'unavailable' }
  try {
    if (request === 'push.status') {
      return { type: 'push.permission', value: await permission() }
    }
    if (request === 'push.enable') {
      let state = await permission()
      if (state !== 'granted') {
        await Notifications.requestPermissionsAsync()
        state = await permission()
      }
      if (state !== 'granted') return { type: 'push.error', reason: 'denied' }
    }
    const token = await deviceToken()
    return token === null ? { type: 'push.error', reason: 'failed' } : { type: 'push.token', token }
  } catch {
    return { type: 'push.error', reason: 'failed' }
  }
}
