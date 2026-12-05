// Builds the demo for the web with each kit, reports gzip sizes, then loads each
// build in headless Chromium, runs the on-device probes, and saves screenshots.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'

const variants = (process.env.VARIANTS ?? 'current,tamagui,tamagui-compiler').split(',')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const report = {}
mkdirSync('dist/report', { recursive: true })

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {})
for (const variant of variants) {
  const entry = { }
  try {
    execFileSync('npx', ['vite', 'build'], { env: { ...process.env, VARIANT: variant }, stdio: 'pipe', encoding: 'utf8' })
  } catch (error) {
    report[variant] = { buildError: String(error.stderr || error.stdout || error).split('\n').slice(0, 12).join('\n') }
    continue
  }
  const root = join('dist', `web-${variant}`)
  let js = 0, css = 0
  for (const file of readdirSync(join(root, 'assets'))) {
    const size = gzipSync(readFileSync(join(root, 'assets', file)), { level: 9 }).length
    if (file.endsWith('.js')) js += size
    else if (file.endsWith('.css')) css += size
  }
  entry.jsGzipKB = +(js / 1024).toFixed(1)
  entry.cssGzipKB = +(css / 1024).toFixed(1)

  const server = http.createServer((req, res) => {
    let path = req.url.split('?')[0]
    if (path === '/') path = '/web/index.html'
    const file = join(root, path)
    if (!existsSync(file)) { res.statusCode = 404; return res.end() }
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
    res.end(readFileSync(file))
  }).listen(0)
  const port = server.address().port
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('404')) errors.push(message.text().slice(0, 300)) })
  await page.goto(`http://localhost:${port}/`)
  await page.waitForSelector('text=On-device probes', { timeout: 15000 }).catch((error) => errors.push(`no render: ${error.message.slice(0, 120)}`))
  await page.screenshot({ path: `dist/report/${variant}-light.png` })
  const click = async (name) => { await page.getByText(name, { exact: true }).first().click(); }
  try {
    await click('Remount list'); await page.waitForTimeout(500)
    await click('Theme ×10'); await page.waitForTimeout(2500)
    await click('Scroll 4 s'); await page.waitForTimeout(5000)
    entry.probes = await page.evaluate(() => document.body.innerText.split('\n').filter((line) => /^(Scroll:|Theme switch)/.test(line)))
    await page.screenshot({ path: `dist/report/${variant}-after.png` })
  } catch (error) { errors.push(`probe: ${String(error).slice(0, 200)}`) }
  entry.errors = errors
  report[variant] = entry
  await page.close()
  server.close()
}
await browser.close()
writeFileSync('dist/report/web.json', JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
