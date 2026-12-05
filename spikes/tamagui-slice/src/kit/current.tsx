// The demo's component kit built from the app's current shared primitives.
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { ColorSchemeContext } from '@stockbot/ui/theme'
import { ToastHost } from '@stockbot/ui/primitives'

export {
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
  showToast,
} from '@stockbot/ui/primitives'

export const KIT_NAME = 'current'

export function KitProvider({ scheme, children }: { scheme: 'light' | 'dark'; children: ReactNode }) {
  return <ColorSchemeContext.Provider value={scheme}>{children}</ColorSchemeContext.Provider>
}

// The shared toast host positions itself with web-only styles, so on a device it
// needs a frame to sit in.
export function ToastLayer() {
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', padding: 12 }]}>
      <ToastHost />
    </View>
  )
}
