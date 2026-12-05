import { resolve } from 'node:path'
import { defineConfig, type PluginOption } from 'vite'
import react from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { tamaguiPlugin } from '@tamagui/vite-plugin'

const variant = process.env.VARIANT ?? 'baseline'
const root = import.meta.dirname
const plugins: PluginOption[] = []
if (variant === 'unistyles') {
  plugins.push(react(), babel({ plugins: [['react-native-unistyles/plugin', { root: 'src' }]] }))
} else {
  plugins.push(react())
}
if (variant === 'tamagui-compiler') {
  plugins.push(tamaguiPlugin({ config: './src/tamagui.config.ts', components: ['@tamagui/core'] }))
}
const entry = variant.startsWith('tamagui') ? 'tamagui' : variant
export default defineConfig({
  root,
  plugins,
  define: { 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
  resolve: { alias: { 'react-native': 'react-native-web' }, dedupe: ['react', 'react-dom', 'react-native-web'] },
  build: {
    outDir: `dist/${variant}`, emptyOutDir: true, minify: true,
    rollupOptions: { input: resolve(root, `entry-${entry}.html`) },
  },
})
