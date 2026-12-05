import { statSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const Metro = require('metro')
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config')
const out = {}
for (const variant of ['baseline', 'tamagui', 'unistyles']) {
  process.env.SPIKE_VARIANT = variant
  const base = getDefaultConfig(process.cwd())
  const config = mergeConfig(base, { projectRoot: process.cwd(), watchFolders: [process.cwd()], resetCache: true, reporter: { update() {} } })
  const outFile = `dist/native-${variant}.js`
  try {
    await Metro.runBuild(config, { entry: `native/${variant}.tsx`, platform: 'android', dev: false, minify: true, out: outFile })
    const buf = readFileSync(outFile)
    out[variant] = { bytes: buf.length, gzip: gzipSync(buf, { level: 9 }).length }
  } catch (e) { out[variant] = { error: String(e.message ?? e).split('\n').slice(0, 6).join('\n') } }
}
console.log(JSON.stringify(out, null, 2))
