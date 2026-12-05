import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
const out = {}
for (const variant of ['baseline', 'tamagui-runtime', 'tamagui-compiler', 'unistyles']) {
  const log = []
  try {
    execFileSync('npx', ['vite', 'build'], { env: { ...process.env, VARIANT: variant }, stdio: 'pipe', encoding: 'utf8' })
  } catch (e) { out[variant] = { error: String(e.stderr || e.stdout || e).split('\n').slice(0, 12).join('\n') }; continue }
  const dir = join('dist', variant, 'assets')
  let js = 0, css = 0
  for (const f of readdirSync(dir)) {
    const buf = readFileSync(join(dir, f)); const gz = gzipSync(buf, { level: 9 }).length
    if (f.endsWith('.js')) js += gz; else if (f.endsWith('.css')) css += gz
  }
  out[variant] = { jsGzip: js, cssGzip: css }
}
console.log(JSON.stringify(out, null, 2))
