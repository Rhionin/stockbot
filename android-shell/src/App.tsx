import { useEffect, useRef, useState } from 'react'
import { BackHandler, Linking, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import * as Notifications from 'expo-notifications'
import { WebView } from 'react-native-webview'
import { Button, Stack, Text, Title } from '@stockbot/ui/primitives'
import { useTheme } from '@stockbot/ui/theme'
import { answer, appVersion, pushEnabled, setUpNotifications } from './notifications'
import { alertTarget, bridgeScript, hasQuickScanRequest, parseRequest, QUICK_SCAN_INTENT_URL, QUICK_SCAN_PARAM, replyScript, responseUrl, trustedPage } from '@stockbot/shared/androidBridge'

const APP_URL = 'https://stockbot.rhionin.com'

setUpNotifications()

// A notification tapped while the app was closed is the page to open first.
function launchUri(): string {
  if (!pushEnabled) return APP_URL
  const last = Notifications.getLastNotificationResponse()
  if (last === null) return APP_URL
  Notifications.clearLastNotificationResponse()
  return alertTarget(responseUrl(last), APP_URL) ?? APP_URL
}

function Offline({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={{ flex: 1, padding: 24, justifyContent: 'center' }}>
      <Stack gap="md">
        <Title order={2}>Can't reach Stockbot</Title>
        <Text>Check your connection, then try again.</Text>
        <Button onPress={onRetry} fullWidth>
          Try again
        </Button>
      </Stack>
    </View>
  )
}

function Screen() {
  const theme = useTheme()
  const web = useRef<WebView>(null)
  const canGoBack = useRef(false)
  const defaultUri = useRef(APP_URL)
  const [uri, setUri] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    let quickScanCount = 0
    const openQuickScan = () => {
      // A distinct source wakes the existing WebView on every widget tap.
      quickScanCount += 1
      setUri(`${APP_URL}/?${QUICK_SCAN_PARAM}=${quickScanCount}`)
      setFailed(false)
    }
    const link = Linking.addEventListener('url', ({ url }) => {
      if (url === QUICK_SCAN_INTENT_URL) openQuickScan()
    })
    void Linking.getInitialURL().catch(() => null).then((initialUrl) => {
      if (cancelled) return
      const notificationUri = launchUri()
      if (quickScanCount > 0) return
      if (initialUrl === QUICK_SCAN_INTENT_URL) openQuickScan()
      else {
        defaultUri.current = notificationUri
        setUri(notificationUri)
      }
    })
    return () => {
      cancelled = true
      link.remove()
    }
  }, [])

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!canGoBack.current) return false
      web.current?.goBack()
      return true
    })
    return () => sub.remove()
  }, [])

  useEffect(() => {
    if (!pushEnabled) return undefined
    const tapped = Notifications.addNotificationResponseReceivedListener((response) => {
      const target = alertTarget(responseUrl(response), APP_URL)
      if (target !== null) web.current?.injectJavaScript(`window.location.assign(${JSON.stringify(target)}); true;`)
    })
    const rotated = Notifications.addPushTokenListener((token) => {
      if (typeof token.data !== 'string') return
      web.current?.injectJavaScript(replyScript({ type: 'push.token-changed', token: token.data }))
    })
    return () => {
      tapped.remove()
      rotated.remove()
    }
  }, [])

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.color('--stock-color-body') }}>
      {failed ? (
        <Offline onRetry={() => setFailed(false)} />
      ) : uri !== null && (
        <WebView
          ref={web}
          source={{ uri }}
          injectedJavaScriptBeforeContentLoaded={bridgeScript(pushEnabled ? 'fcm' : 'none', appVersion)}
          onMessage={(event) => {
            if (!trustedPage(event.nativeEvent.url, APP_URL)) return
            const request = parseRequest(event.nativeEvent.data)
            if (request === null) return
            void answer(request).then((reply) => web.current?.injectJavaScript(replyScript(reply)))
          }}
          style={{ flex: 1 }}
          sharedCookiesEnabled
          domStorageEnabled
          mediaPlaybackRequiresUserAction={false}
          onNavigationStateChange={(state) => {
            canGoBack.current = state.canGoBack
          }}
          onShouldStartLoadWithRequest={(request) => {
            if (request.url.startsWith(APP_URL) || request.url.startsWith('about:')) return true
            void Linking.openURL(request.url)
            return false
          }}
          onError={({ nativeEvent }) => {
            const url = nativeEvent.url
            const retryQuickScan = trustedPage(url, APP_URL) && hasQuickScanRequest(new URL(url).searchParams)
            setUri(retryQuickScan ? url : defaultUri.current)
            canGoBack.current = false
            setFailed(true)
          }}
        />
      )}
    </SafeAreaView>
  )
}

export function App() {
  return (
    <SafeAreaProvider>
      <Screen />
    </SafeAreaProvider>
  )
}
