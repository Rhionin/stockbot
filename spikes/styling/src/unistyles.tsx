import { createRoot } from 'react-dom/client'
import { Pressable, Text, View } from 'react-native'
import { StyleSheet, UnistylesRuntime } from 'react-native-unistyles'
import { dark, light } from '../tokens'

StyleSheet.configure({
  themes: { light, dark },
  settings: { initialTheme: 'light' },
})

function App() {
  return (
    <View style={styles.root}>
      <Pressable accessibilityRole="button" style={styles.btn}
        onPress={() => UnistylesRuntime.setTheme(UnistylesRuntime.themeName === 'light' ? 'dark' : 'light')}>
        <Text style={styles.label}>Toggle scheme</Text>
      </Pressable>
    </View>
  )
}
const styles = StyleSheet.create((t) => ({
  root: { backgroundColor: t.surface, padding: 16 },
  btn: { backgroundColor: t.bg, borderRadius: t.radius, paddingVertical: t.padV, paddingHorizontal: t.padH, minHeight: 36, justifyContent: 'center' },
  label: { color: t.text, fontWeight: '600' },
}))
createRoot(document.getElementById('root')!).render(<App />)
