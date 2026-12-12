// Regenerates every brand PNG (web icons, logo.png, Android launcher icons) from the SVG sources; run `node scripts/render-brand-icons.mjs` after editing mark.svg or favicon.svg.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(root, 'frontend', 'package.json'))
// @playwright/test is in frontend/node_modules; set NODE_PATH to a global install otherwise.
let chromium
try {
  ;({ chromium } = require('@playwright/test'))
} catch {
  ;({ chromium } = require('playwright'))
}

const mark = readFileSync(join(root, 'frontend/public/mark.svg'), 'utf8')
const tile = readFileSync(join(root, 'frontend/public/favicon.svg'), 'utf8')
// The tile without its teal square: a white can and sights for the adaptive foreground.
const tileArt = tile.replace(/\s*<rect width="128" height="128"[^>]*\/>/, '')
if (tileArt === tile) throw new Error('favicon.svg no longer has the teal tile rect to strip')

const sized = (svg, px) => svg.replace('<svg ', `<svg width="${px}" height="${px}" `)

// Android masks adaptive icons; only the centre 66% (a 676px circle of 1024) is guaranteed
// visible. The sights reach 69.3 units from the can's centre, so 4.8px per unit keeps them inside.
const ADAPTIVE_UNITS = 128
const ADAPTIVE_PX = Math.round(ADAPTIVE_UNITS * 4.8)

const whiteSilhouette = `<svg width="0" height="0" style="position:absolute"><filter id="white" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1 0"/></filter></svg>`

const jobs = [
  { out: 'internal/brand/logo.png', px: 512, svg: mark },
  { out: 'frontend/public/icon-512.png', px: 512, svg: tile },
  { out: 'frontend/public/icon-192.png', px: 192, svg: tile },
  { out: 'frontend/public/apple-touch-icon.png', px: 180, svg: tile },
  { out: 'frontend/public/favicon-32.png', px: 32, svg: tile },
  { out: 'frontend/public/favicon-16.png', px: 16, svg: tile },
  { out: 'android-shell/assets/icon.png', px: 1024, svg: tile },
  { out: 'android-shell/assets/adaptive-icon-foreground.png', px: 1024, svg: tileArt, inner: ADAPTIVE_PX },
  { out: 'android-shell/assets/adaptive-icon-monochrome.png', px: 1024, svg: tileArt, inner: ADAPTIVE_PX, mono: true },
]

const browser = await chromium.launch()
try {
  for (const job of jobs) {
    const page = await browser.newPage({ viewport: { width: job.px, height: job.px }, deviceScaleFactor: 1 })
    const art = sized(job.svg, job.inner ?? job.px)
    const filter = job.mono ? 'filter:url(#white);' : ''
    await page.setContent(
      `<body style="margin:0;background:${job.background ?? 'transparent'};width:${job.px}px;height:${job.px}px;display:flex;align-items:center;justify-content:center">${whiteSilhouette}<div style="${filter}line-height:0">${art}</div></body>`,
    )
    writeFileSync(join(root, job.out), await page.screenshot({ omitBackground: !job.background }))
    await page.close()
    console.log(`${job.out} ${job.px}x${job.px}`)
  }
} finally {
  await browser.close()
}
