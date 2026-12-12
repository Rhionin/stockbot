// Bridge between the web app in the WebView and Android notifications.
// The page asks (push.enable, push.disable, push.status); this file answers
// with the Firebase device token or the permission state. The pure helpers
// are separate from the native calls so the message and URL rules stay small.

export type PushRequest = 'push.enable' | 'push.disable' | 'push.status'

export type PushReply =
  | { type: 'push.token'; token: string }
  | { type: 'push.token-changed'; token: string }
  | { type: 'push.error'; reason: 'denied' | 'unavailable' | 'failed' }
  | { type: 'push.permission'; value: 'granted' | 'denied' | 'default' }

export const CHANNEL_ID = 'scan-alerts'
export const SHELL_EVENT = 'stockbot-shell'

const requests: readonly string[] = ['push.enable', 'push.disable', 'push.status']

// parseRequest reads a message from the page. Anything that is not one of the
// three requests is ignored, including valid JSON of another shape.
export function parseRequest(raw: string): PushRequest | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const type = (value as { type?: unknown }).type
  return typeof type === 'string' && requests.includes(type) ? (type as PushRequest) : null
}

// trustedPage is true only for the Stockbot site. The page's address comes
// from the WebView, not from the message, so a frame cannot claim it.
export function trustedPage(pageUrl: string, appUrl: string): boolean {
  try {
    return new URL(pageUrl).origin === new URL(appUrl).origin
  } catch {
    return false
  }
}

// alertTarget turns the url a notification carries into an address inside the
// app, or null. A scan alert carries a path such as /?scanAlert=stock_in.
// Anything that points at another site is dropped, so a notification cannot
// send the WebView somewhere else.
export function alertTarget(raw: unknown, appUrl: string): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  try {
    const base = new URL(appUrl)
    const target = new URL(raw.trim(), base)
    if (target.origin !== base.origin) return null
    return target.toString()
  } catch {
    return null
  }
}

// bridgeScript runs before the page loads and tells it what this app can do.
export function bridgeScript(push: 'fcm' | 'none', version: string): string {
  const info = JSON.stringify({ platform: 'android', push, version })
  return `window.StockbotShell = ${info}; true;`
}

// replyScript delivers a reply to the page as an event. The reply is encoded
// as JSON, never spliced in as code.
export function replyScript(reply: PushReply): string {
  return `window.dispatchEvent(new CustomEvent(${JSON.stringify(SHELL_EVENT)}, { detail: ${JSON.stringify(reply)} })); true;`
}

// responseUrl finds the address a tapped notification carries. Firebase puts
// the data map on the message; where expo-notifications exposes it depends on
// whether the app was running, so both places are read.
export function responseUrl(response: unknown): unknown {
  const request = (response as { notification?: { request?: unknown } } | null)?.notification?.request as
    | { content?: { data?: { url?: unknown } }; trigger?: { remoteMessage?: { data?: { url?: unknown } } } }
    | undefined
  return request?.content?.data?.url ?? request?.trigger?.remoteMessage?.data?.url
}
