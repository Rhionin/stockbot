import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { dark, light } from '../tokens'

function App() {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light')
  const t = scheme === 'light' ? light : dark
  return (
    <View style={{ backgroundColor: t.surface, padding: 16 }}>
      <Pressable accessibilityRole="button" onPress={() => setScheme(scheme === 'light' ? 'dark' : 'light')}
        style={({ pressed }) => [styles.btn, { backgroundColor: pressed ? t.bgPressed : t.bg, borderRadius: t.radius }]}>
        <Text style={[styles.label, { color: t.text }]}>Toggle scheme</Text>
      </Pressable>
    </View>
  )
}
const styles = StyleSheet.create({ btn: { paddingVertical: 8, paddingHorizontal: 16, minHeight: 36, justifyContent: 'center' }, label: { fontWeight: '600' } })
createRoot(document.getElementById('root')!).render(<App />)
