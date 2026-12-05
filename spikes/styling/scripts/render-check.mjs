import { createRequire } from 'node:module'
import http from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
const require = createRequire('/home/user/stockbot/frontend/package.json')
const { chromium } = require('playwright')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })
const res = {}
for (const variant of ['baseline', 'tamagui-runtime', 'tamagui-compiler', 'unistyles']) {
  const entry = variant.startsWith('tamagui') ? 'tamagui' : variant
  const root = join('dist', variant)
  const server = http.createServer((req, rsp) => {
    let p = req.url.split('?')[0]; if (p === '/') p = `/entry-${entry}.html`
    const f = join(root, p); if (!existsSync(f)) { rsp.statusCode = 404; return rsp.end() }
    rsp.setHeader('content-type', types[extname(f)] ?? 'application/octet-stream'); rsp.end(readFileSync(f))
  }).listen(0)
  const port = server.address().port
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)) })
  await page.goto(`http://localhost:${port}/`)
  await page.waitForTimeout(300)
  const btn = page.getByRole('button', { name: 'Toggle scheme' })
  const read = () => btn.evaluate((el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, radius: s.borderRadius, pad: s.padding, h: el.getBoundingClientRect().height, page: getComputedStyle(el.parentElement).backgroundColor } })
  let before, after, err
  try { before = await read(); await btn.click(); await page.waitForTimeout(200); after = await read() } catch (e) { err = String(e).slice(0, 200) }
  res[variant] = { before, after, err, errors, styleTags: await page.evaluate(() => document.querySelectorAll('style').length) }
  await page.screenshot({ path: `dist/${variant}.png` })
  await page.close(); server.close()
}
await browser.close()
console.log(JSON.stringify(res, null, 1))
