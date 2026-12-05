import { resolve } from 'node:path'
import { defineConfig, type PluginOption } from 'vite'
import react from '@vitejs/plugin-react'
import { tamaguiPlugin } from '@tamagui/vite-plugin'

// VARIANT: current | tamagui | tamagui-compiler
const variant = process.env['VARIANT'] ?? 'current'
const kit = variant === 'current' ? 'current' : 'tamagui'
const here = import.meta.dirname
const repo = resolve(here, '../..')
const modules = (name: string) => resolve(here, 'node_modules', name)

const plugins: PluginOption[] = [react()]
if (variant === 'tamagui-compiler') {
  plugins.push(tamaguiPlugin({ config: './src/kit/tamagui.config.ts', components: ['tamagui'] }))
}

export default defineConfig({
  root: here,
  plugins,
  define: {
    ...(process.env['DEV_BUILD'] ? { __DEV__: 'true', 'process.env.NODE_ENV': '"development"' } : { __DEV__: 'false', 'process.env.NODE_ENV': '"production"' }),
    'process.env.TAMAGUI_TARGET': '"web"',
  },
  resolve: {
    alias: [
      { find: '@spike/web-css', replacement: variant === 'current' ? `${repo}/ui/src/theme/theme.css` : resolve(here, 'web/empty.css') },
      { find: '@spike/kit', replacement: resolve(here, 'src/kit', kit) },
      { find: /^@stockbot\/ui\//, replacement: `${repo}/ui/src/` },
      { find: /^@stockbot\/shared\//, replacement: `${repo}/shared/` },
      { find: /^react-native$/, replacement: modules('react-native-web') },
      { find: /^react$/, replacement: modules('react') },
      { find: /^react\//, replacement: `${modules('react')}/` },
      { find: /^react-dom$/, replacement: modules('react-dom') },
      { find: /^react-dom\//, replacement: `${modules('react-dom')}/` },
    ],
    extensions: ['.web.tsx', '.web.ts', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
  },
  server: { fs: { allow: [repo] } },
  build: { outDir: `dist/web-${variant}`, emptyOutDir: true, minify: true, rollupOptions: { input: resolve(here, 'web/index.html') } },
})
