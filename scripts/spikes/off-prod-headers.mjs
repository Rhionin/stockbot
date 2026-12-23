// Issue #1161: read-only check of cross-site headers on Open Food Facts production.
// Sends only OPTIONS and GET, never a write. Run from frontend/:
//   node ../scripts/spikes/off-prod-headers.mjs
import http from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(process.cwd() + '/')
const { chromium } = require('playwright')

const BASE = 'https://world.openfoodfacts.org'
const ORIGIN = 'http://127.0.0.1:5173'
const TIMEOUT = 20000
const GET_URL = `${BASE}/api/v2/product/3017620422003.json?fields=code`
const PREFLIGHT_PATHS = ['/cgi/product_jqm2.pl', '/cgi/product_image_upload.pl', '/api/v3/product/3017620422003']

const pick = (h) => ({
  acao: h.get('access-control-allow-origin'),
  acam: h.get('access-control-allow-methods'),
  acah: h.get('access-control-allow-headers'),
  acac: h.get('access-control-allow-credentials'),
})

async function curlLike(method, url, headers) {
  try {
    const r = await fetch(url, { method, headers, signal: AbortSignal.timeout(TIMEOUT), redirect: 'manual' })
    return { method, url, status: r.status, ...pick(r.headers) }
  } catch (e) {
    return { method, url, error: String(e) }
  }
}

for (const p of PREFLIGHT_PATHS) {
  console.log(JSON.stringify(await curlLike('OPTIONS', BASE + p, {
    Origin: ORIGIN,
    'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'content-type',
  })))
}
console.log(JSON.stringify(await curlLike('GET', GET_URL, { Origin: ORIGIN })))

const server = http.createServer((_req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end('<!doctype html><title>probe</title>')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const pageOrigin = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  const page = await browser.newPage()
  await page.goto(pageOrigin, { timeout: TIMEOUT })
  const out = await page.evaluate(async ({ url, t }) => {
    try {
      const r = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(t) })
      return { ok: true, status: r.status, body: (await r.text()).slice(0, 200) }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  }, { url: GET_URL, t: TIMEOUT })
  console.log(JSON.stringify({ browserGet: out, pageOrigin }))
} finally {
  await browser.close()
  server.close()
}
