/** Turns what someone typed into the address the app is served from, or null if it cannot be one. */
export function normalizeServerUrl(input: string): string | null {
  let text = input.trim()
  if (text === '') return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.hostname === '') return null
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`
}

/** Whether a page address belongs to the server the app was pointed at. */
export function isSameServer(serverUrl: string, pageUrl: string): boolean {
  try {
    return new URL(pageUrl).origin === new URL(serverUrl).origin
  } catch {
    return false
  }
}
