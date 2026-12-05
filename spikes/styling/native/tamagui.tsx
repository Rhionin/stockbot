import { useState } from 'react'
import { AppRegistry } from 'react-native'
import { TamaguiProvider, Text, View, styled } from '@tamagui/core'
import config from '../src/tamagui.config'
const Btn = styled(View, { name: 'Btn', role: 'button', backgroundColor: '$btn', borderRadius: '$1', paddingVertical: '$1', paddingHorizontal: '$2', minHeight: '$3', justifyContent: 'center', pressStyle: { backgroundColor: '$btnPressed' } })
const Label = styled(Text, { name: 'BtnLabel', color: '$btnText', fontWeight: '600' })
function App() {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light')
  return (
    <TamaguiProvider config={config} defaultTheme={scheme}>
      <View backgroundColor="$background" padding={16}>
        <Btn onPress={() => setScheme(scheme === 'light' ? 'dark' : 'light')}><Label>Toggle scheme</Label></Btn>
      </View>
    </TamaguiProvider>
  )
}
AppRegistry.registerComponent('spike', () => App)
