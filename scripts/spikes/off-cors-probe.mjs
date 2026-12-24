// Spike for issue #1150: can a page on another origin write to Open Food Facts staging?
// Staging only, public test login. Run: timeout 300 node scripts/spikes/off-cors-probe.mjs
// (from frontend/ so `playwright` resolves, or set NODE_PATH=frontend/node_modules).
import http from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(process.cwd() + '/')
const { chromium } = require('playwright')

const BASE = 'https://world.openfoodfacts.net'
const CODE = process.env.OFF_CODE || '2000000' + String(Date.now()).slice(-6)
const TIMEOUT = 20000
const BASIC = 'Basic ' + Buffer.from('off:off').toString('base64')

const server = http.createServer((_req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end('<!doctype html><title>probe</title>')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const page = await browser.newPage()
const net = []
page.on('request', (r) => {
  if (r.url().startsWith(BASE)) net.push({ kind: 'req', method: r.method(), url: r.url() })
})
page.on('response', (r) => {
  if (!r.url().startsWith(BASE)) return
  const h = r.headers()
  net.push({
    kind: 'res',
    method: r.request().method(),
    url: r.url(),
    status: r.status(),
    acao: h['access-control-allow-origin'],
    acam: h['access-control-allow-methods'],
    acah: h['access-control-allow-headers'],
  })
})
page.on('requestfailed', (r) => {
  if (r.url().startsWith(BASE)) net.push({ kind: 'fail', method: r.method(), url: r.url(), error: r.failure()?.errorText })
})
await page.goto(origin, { timeout: TIMEOUT })

// Runs in the page: one fetch, never credentials:'include'.
async function call(name, spec) {
  const mark = net.length
  const out = await page.evaluate(async ({ spec, TIMEOUT }) => {
    // Open Food Facts refuses tiny images ("The picture is too small"), so draw a
    // photo-sized JPEG: a gradient with random shapes, different on every run.
    async function photo() {
      const canvas = new OffscreenCanvas(1200, 900)
      const ctx = canvas.getContext('2d')
      const g = ctx.createLinearGradient(0, 0, 1200, 900)
      g.addColorStop(0, `hsl(${Math.random() * 360} 60% 70%)`)
      g.addColorStop(1, `hsl(${Math.random() * 360} 60% 35%)`)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, 1200, 900)
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = `hsl(${Math.random() * 360} 70% 50% / 0.6)`
        ctx.beginPath()
        ctx.arc(Math.random() * 1200, Math.random() * 900, 20 + Math.random() * 120, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 64px sans-serif'
      ctx.fillText('Stockbot probe ' + new Date().toISOString(), 40, 120)
      return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
    }
    const fd = new FormData()
    if (spec.fields) for (const [k, v] of Object.entries(spec.fields)) fd.append(k, v)
    if (spec.file) {
      fd.append(spec.file.name, await photo(), 'front.jpg')
    }
    const init = { method: spec.method, headers: spec.headers || {}, signal: AbortSignal.timeout(TIMEOUT) }
    if (spec.json) {
      init.body = JSON.stringify(spec.json)
      init.headers['content-type'] = 'application/json'
    } else if (spec.method !== 'GET') init.body = fd
    try {
      const r = await fetch(spec.url, init)
      const text = await r.text()
      return { ok: true, status: r.status, body: text.slice(0, 400) }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  }, { spec, TIMEOUT })
  await new Promise((r) => setTimeout(r, 300))
  const wire = net.slice(mark)
  const row = { name, page: out, preflight: wire.some((w) => w.method === 'OPTIONS'), wire }
  console.log(JSON.stringify(row))
  return row
}

const auth = { Authorization: BASIC }
const cred = { user_id: process.env.OFF_USER || 'off', password: process.env.OFF_PASS || 'off' }

for (const [label, hdr] of [['basic-auth', auth], ['no-basic-auth', {}]]) {
  await call(`1 text edit (${label})`, {
    method: 'POST', url: `${BASE}/cgi/product_jqm2.pl`, headers: hdr,
    fields: { code: CODE, ...cred, product_name: 'Stockbot CORS probe', comment: 'cors probe' },
  })
  await call(`2 photo upload (${label})`, {
    method: 'POST', url: `${BASE}/cgi/product_image_upload.pl`, headers: hdr,
    fields: { code: CODE, ...cred, imagefield: 'front_en' },
    file: { name: 'imgupload_front_en' },
  })
}
await call('3a v3 product write (basic-auth)', {
  method: 'PATCH', url: `${BASE}/api/v3/product/${CODE}`, headers: auth,
  json: { ...cred, product: { product_name: 'Stockbot CORS probe v3' } },
})
await call('3b v3 product write POST (basic-auth)', {
  method: 'POST', url: `${BASE}/api/v3/product/${CODE}`, headers: auth,
  json: { ...cred, product: { product_name: 'Stockbot CORS probe v3' } },
})
await call('4 read-back (basic-auth)', { method: 'GET', url: `${BASE}/api/v2/product/${CODE}.json?fields=code,product_name,images`, headers: auth })
await call('4 read-back (no-basic-auth)', { method: 'GET', url: `${BASE}/api/v2/product/${CODE}.json?fields=code,product_name,images` })

console.log(JSON.stringify({ origin, code: CODE }))
await browser.close()
server.close()
