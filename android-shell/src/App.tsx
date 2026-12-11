import { useEffect, useRef, useState } from 'react'
import { BackHandler, Linking, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import { Button, Stack, Text, Title } from '@stockbot/ui/primitives'
import { useTheme } from '@stockbot/ui/theme'

const APP_URL = 'https://stockbot.rhionin.com'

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
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!canGoBack.current) return false
      web.current?.goBack()
      return true
    })
    return () => sub.remove()
  }, [])

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.color('--stock-color-body') }}>
      {failed ? (
        <Offline
          onRetry={() => {
            setFailed(false)
            setAttempt((n) => n + 1)
          }}
        />
      ) : (
        <WebView
          key={attempt}
          ref={web}
          source={{ uri: APP_URL }}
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
          onError={() => setFailed(true)}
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
