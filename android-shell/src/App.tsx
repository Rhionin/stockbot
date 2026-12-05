import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, Linking, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView, type WebView as WebViewHandle } from 'react-native-webview'
import { Button, Stack, Text, TextInput, Title } from '@stockbot/ui/primitives'
import { useTheme } from '@stockbot/ui/theme'
import { isSameServer, normalizeServerUrl } from './serverUrl'

const STORAGE_KEY = 'stockbot-server-url'

type Phase = { name: 'loading' } | { name: 'connect'; notice?: string } | { name: 'app'; url: string }

/** Whether the address answers like a Stockbot server. */
async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/health`)
    if (!res.ok) return false
    const body = (await res.json()) as { status?: unknown }
    return body.status === 'ok'
  } catch {
    return false
  }
}

function Connect({ notice, onConnected }: { notice?: string; onConnected: (url: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | undefined>(notice)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const url = normalizeServerUrl(text)
    if (url === null) {
      setError('Enter the address you use to open Stockbot, such as pantry.example.com.')
      return
    }
    setBusy(true)
    setError(undefined)
    const ok = await reachable(url)
    setBusy(false)
    if (!ok) {
      setError("That address didn't answer like Stockbot. Check it and your connection, then try again.")
      return
    }
    await AsyncStorage.setItem(STORAGE_KEY, url)
    onConnected(url)
  }

  return (
    <View style={{ flex: 1, padding: 24, justifyContent: 'center' }}>
      <Stack gap="md">
        <Title order={2}>Connect to Stockbot</Title>
        <Text>Enter the address of your Stockbot server.</Text>
        <TextInput
          label="Server address"
          value={text}
          onChangeText={setText}
          placeholder="pantry.example.com"
          type="text"
          inputMode="text"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          enterKeyHint="go"
          error={error}
          disabled={busy}
          onKeyDown={(key, preventDefault) => {
            if (key === 'Enter') {
              preventDefault()
              void submit()
            }
          }}
        />
        <Button onPress={() => void submit()} loading={busy} fullWidth>
          Connect
        </Button>
      </Stack>
    </View>
  )
}

function AppView({ url, onChangeServer }: { url: string; onChangeServer: (notice: string) => void }) {
  const web = useRef<WebViewHandle>(null)
  const canGoBack = useRef(false)

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!canGoBack.current) return false
      web.current?.goBack()
      return true
    })
    return () => sub.remove()
  }, [])

  return (
    <WebView
      ref={web}
      source={{ uri: url }}
      style={{ flex: 1 }}
      sharedCookiesEnabled
      domStorageEnabled
      allowsBackForwardNavigationGestures
      mediaPlaybackRequiresUserAction={false}
      onNavigationStateChange={(state) => {
        canGoBack.current = state.canGoBack
      }}
      onShouldStartLoadWithRequest={(request) => {
        if (isSameServer(url, request.url) || request.url.startsWith('about:')) return true
        void Linking.openURL(request.url)
        return false
      }}
      onError={() => onChangeServer("Couldn't reach your Stockbot server. Check the address and your connection.")}
      onHttpError={(event) => {
        if (event.nativeEvent.statusCode >= 500 && event.nativeEvent.url === url) {
          onChangeServer('Your Stockbot server returned an error. Check that it is running.')
        }
      }}
    />
  )
}

function Screen() {
  const theme = useTheme()
  const [phase, setPhase] = useState<Phase>({ name: 'loading' })

  useEffect(() => {
    void AsyncStorage.getItem(STORAGE_KEY).then((saved) => {
      setPhase(saved === null ? { name: 'connect' } : { name: 'app', url: saved })
    })
  }, [])

  const changeServer = useCallback((notice: string) => setPhase({ name: 'connect', notice }), [])

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.color('--stock-color-body') }}>
      {phase.name === 'connect' ? (
        <Connect notice={phase.notice} onConnected={(url) => setPhase({ name: 'app', url })} />
      ) : null}
      {phase.name === 'app' ? <AppView url={phase.url} onChangeServer={changeServer} /> : null}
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
