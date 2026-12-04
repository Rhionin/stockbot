// Release shots for the offline sentence. Not part of the Playwright suite.
// From the repo root, with Node 24 and frontend dependencies installed:
//
//   TZ=America/Denver node frontend/e2e/capture-offline-notice.mjs
//
// The pages render in America/Denver. Shots land in /opt/cursor/artifacts
// (override with OFFLINE_SHOT_DIR). Requires ../bin/stockbot-server
// (go build -o bin/stockbot-server ./cmd/server).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import playwright from '../node_modules/playwright/index.js';

process.env.TZ = 'America/Denver';

const { chromium } = playwright;
const sentence = "Can't reach Stockbot. Check your connection and try again.";
const busySentence = 'Stockbot is busy right now. Try again in a moment.';
const authSentence = "Sign-in isn't set up yet.";
const setupSentence = "Whoever runs this server needs to finish setting it up.";
const repoRoot = join(import.meta.dirname, '..', '..');
const shotDir = process.env.OFFLINE_SHOT_DIR ?? '/opt/cursor/artifacts';
const nodeBin = process.env.NODE_BIN ?? process.execPath;
const apiPort = 18083;
const vitePort = 5174;
const apiURL = `http://127.0.0.1:${apiPort}`;
const webURL = `http://127.0.0.1:${vitePort}`;
const children = [];

mkdirSync(shotDir, { recursive: true });

function start(command, args, options) {
  const child = spawn(command, args, {
    ...options,
    env: { ...process.env, TZ: 'America/Denver', ...(options.env ?? {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', () => {});
  child.stderr?.on('data', () => {});
  children.push(child);
  return child;
}

async function waitForOk(url) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The process is still binding the port.
    }
    await delay(500);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function api(path, init) {
  const response = await fetch(`${apiURL}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${init?.method ?? 'GET'} ${path} ${response.status} ${text}`);
  return text === '' ? null : JSON.parse(text);
}

async function resetPending() {
  const pending = await api('/api/scans?userId=user-1&status=pending');
  for (const row of pending) {
    await api(`/api/scans/${row.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) });
  }
}

async function seedProduct(name, barcode) {
  await api('/api/products', {
    method: 'POST',
    body: JSON.stringify({ name, category: 'Grocery', unitOfMeasure: 'carton' }),
  });
  const products = await api('/api/products');
  const product = products.find((row) => row.name === name);
  if (!product) throw new Error(`missing product ${name}`);
  await api('/api/products/overrides', {
    method: 'POST',
    body: JSON.stringify({ barcode, productId: product.id }),
  });
}

async function seedScan(barcode, direction, commit) {
  const created = await api('/api/scans', {
    method: 'POST',
    body: JSON.stringify({ barcode, direction, userId: 'user-1' }),
  });
  if (commit) {
    await api(`/api/scans/${created.id}/commit`, { method: 'POST', body: JSON.stringify({}) });
  }
}

function toastSettled(info) {
  if (!info) return false;
  for (const item of info.chain) {
    if (Number(item.opacity) < 0.999) return false;
    if (!item.transform || item.transform === 'none') continue;
    const match = item.transform.match(/matrix\(([^)]+)\)/);
    if (!match) return false;
    const [a, b, c, d, tx, ty] = match[1].split(',').map((value) => Number(value.trim()));
    if (Math.abs(a - 1) > 0.01 || Math.abs(b) > 0.01 || Math.abs(c) > 0.01 || Math.abs(d - 1) > 0.01) return false;
    if (Math.abs(tx) > 0.5 || Math.abs(ty) > 0.5) return false;
  }
  const { box, viewport } = info;
  return box.width > 0 && box.height > 0
    && box.top >= -1 && box.left >= -1
    && box.bottom <= viewport.height + 1
    && box.right <= viewport.width + 1;
}

const NOTICE_SELECTOR = '[data-testid="server-notice-banner"], [data-testid="batch-banner"]';

async function readToast(page, selector) {
  return page.evaluate(({ selector: rootSelector, expected }) => {
    const el = [...document.querySelectorAll(rootSelector)].find((node) => node.textContent?.includes(expected));
    if (!el) return null;
    const chain = [];
    let node = el;
    while (node && node.nodeType === 1) {
      const style = getComputedStyle(node);
      chain.push({ opacity: style.opacity, transform: style.transform });
      node = node.parentElement;
    }
    const box = el.getBoundingClientRect();
    return {
      chain,
      box: { top: box.top, left: box.left, right: box.right, bottom: box.bottom, width: box.width, height: box.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  }, { selector, expected: sentence });
}

async function visibleNotice(page, text) {
  const locator = page.getByTestId('server-notice-banner').filter({ hasText: text });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const count = await locator.count();
    for (let index = 0; index < count; index += 1) {
      const box = await locator.nth(index).boundingBox();
      if (box && box.y >= -1 && box.y < 640 && box.height > 8 && box.width > 8) return locator.nth(index);
    }
    await delay(200);
  }
  throw new Error(`no on-screen notice for ${text}`);
}

async function waitForNoticeGone(page, text) {
  await page.waitForFunction((expected) => {
    return [...document.querySelectorAll('[data-testid="server-notice-banner"]')].every((node) => {
      const box = node.getBoundingClientRect();
      const onScreen = box.width > 0 && box.height > 0 && box.top >= -1 && box.top < window.innerHeight;
      return !onScreen || !node.textContent?.includes(expected);
    });
  }, text, { timeout: 15000 });
}

async function waitForSettledToast(page, selector) {
  const toast = page.locator(selector).filter({ hasText: sentence });
  await toast.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(({ selector: rootSelector, expected }) => {
    const el = [...document.querySelectorAll(rootSelector)].find((node) => node.textContent?.includes(expected));
    if (!el) return false;
    let node = el;
    while (node && node.nodeType === 1) {
      const style = getComputedStyle(node);
      if (Number(style.opacity) < 0.999) return false;
      const transform = style.transform;
      if (transform && transform !== 'none') {
        const match = transform.match(/matrix\(([^)]+)\)/);
        if (!match) return false;
        const [a, b, c, d, tx, ty] = match[1].split(',').map((value) => Number(value.trim()));
        if (Math.abs(a - 1) > 0.01 || Math.abs(b) > 0.01 || Math.abs(c) > 0.01 || Math.abs(d - 1) > 0.01) return false;
        if (Math.abs(tx) > 0.5 || Math.abs(ty) > 0.5) return false;
      }
      node = node.parentElement;
    }
    const box = el.getBoundingClientRect();
    return box.top >= -1 && box.left >= -1 && box.bottom <= window.innerHeight + 1 && box.right <= window.innerWidth + 1;
  }, { selector, expected: sentence }, { timeout: 10000 });
  await page.waitForTimeout(600);
  const info = await readToast(page, selector);
  if (!toastSettled(info)) throw new Error(`toast was not settled: ${JSON.stringify(info)}`);
}

async function captureWeb(browser) {
  const shots = [
    { width: 390, height: 844, scheme: 'light', barcode: '37339081', name: 'Settled milk', file: 'web_offline_confirm_390_light.png', other: 'web_offline_inventory_390_light.png', cleared: 'web_offline_cleared_inventory_390_light.png' },
    { width: 390, height: 844, scheme: 'dark', barcode: '37339091', name: 'Settled milk dark', file: 'web_offline_confirm_390_dark.png' },
    { width: 1280, height: 800, scheme: 'light', barcode: '37312881', name: 'Settled milk wide', file: 'web_offline_confirm_1280_light.png' },
  ];

  for (const shot of shots) {
    await resetPending();
    await seedProduct(shot.name, shot.barcode);
    if (shot.remove) {
      await seedScan(shot.barcode, 'stock_in', true);
      await seedScan(shot.barcode, 'stock_out', true);
    }
    const context = await browser.newContext({
      viewport: { width: shot.width, height: shot.height },
      colorScheme: shot.scheme,
      locale: 'en-US',
      timezoneId: 'America/Denver',
      baseURL: webURL,
    });
    const page = await context.newPage();
    await page.goto(webURL);
    await page.waitForFunction(
      (scheme) => document.documentElement.getAttribute('data-mantine-color-scheme') === scheme,
      shot.scheme,
    );
    const mode = page.getByRole('alert').filter({ hasText: /^Mode: stock_(in|out)/ });
    await mode.waitFor({ state: 'visible' });
    const scanner = page.getByRole('textbox', { name: 'Barcode scanner input' });
    if (!(await page.getByText('Mode: stock_in').isVisible())) {
      await scanner.fill('STOCK_IN');
      await scanner.press('Enter');
      await page.getByText('Mode: stock_in').waitFor({ state: 'visible' });
    }
    await scanner.fill(shot.barcode);
    await scanner.press('Enter');
    const card = page.getByRole('article', { name: new RegExp(`^Scan ${shot.barcode}(,|$)`) });
    await card.waitFor({ state: 'visible' });
    await context.setOffline(true);
    await card.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.getByText(sentence).waitFor({ state: 'visible' });
    await waitForSettledToast(page, NOTICE_SELECTOR);
    const bannerBox = await page.getByTestId('server-notice-banner').boundingBox();
    const tabBox = await page.getByRole('tab', { name: 'Stock in' }).boundingBox();
    const titleBox = await page.getByRole('heading', { name: 'Scan queue' }).boundingBox();
    if (!bannerBox || !tabBox || !titleBox || bannerBox.top < tabBox.bottom - 1 || bannerBox.top < titleBox.bottom - 1) {
      throw new Error(`queue banner is not below the tabs: ${JSON.stringify({ bannerBox, tabBox, titleBox })}`);
    }
    if (await page.getByText('Failed to fetch').count()) throw new Error('raw fetch text is visible');
    if (await page.locator("[data-ui~='restock-toast']").count()) throw new Error('offline notice used a toast');
    await page.screenshot({ path: join(shotDir, shot.file) });
    console.log('saved', shot.file);

    if (shot.other) {
      await page.getByRole('link', { name: 'Inventory' }).click();
      await page.getByRole('heading', { name: 'Inventory' }).waitFor({ state: 'visible' });
      await waitForSettledToast(page, NOTICE_SELECTOR);
      await page.screenshot({ path: join(shotDir, shot.other) });
      console.log('saved', shot.other);
    }

    if (shot.cleared) {
      await context.setOffline(false);
      await page.reload();
      await page.getByRole('heading', { name: 'Inventory' }).waitFor({ state: 'visible' });
      await page.getByText(sentence).waitFor({ state: 'hidden' });
      await page.locator("[data-ui~='restock-toast']").waitFor({ state: 'detached' });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shotDir, shot.cleared) });
      console.log('saved', shot.cleared);
    }
    await context.close();
  }
}

async function captureWebStartup(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'America/Denver',
    baseURL: webURL,
  });
  const page = await context.newPage();
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not found' }) }));
  await page.route('**/api/session', (route) => route.fulfill({
    status: 503,
    contentType: 'text/html',
    body: '<html>gateway</html>',
  }));
  await page.goto(webURL);
  await page.getByText(sentence).waitFor({ state: 'visible' });
  const bannerBox = await page.getByTestId('server-notice-banner').boundingBox();
  const brandBox = await page.locator('.login-brand').boundingBox();
  if (!bannerBox || !brandBox || bannerBox.bottom > brandBox.top + 1) {
    throw new Error(`startup banner is not above the wordmark: ${JSON.stringify({ bannerBox, brandBox })}`);
  }
  await page.screenshot({ path: join(shotDir, 'web_offline_startup_390_light.png') });
  console.log('saved web_offline_startup_390_light.png');
  await context.close();
}

async function captureWebAuth(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'America/Denver',
    baseURL: webURL,
  });
  const page = await context.newPage();
  await page.route('**/api/auth/session', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not found' }) }));
  await page.route('**/api/session', (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'auth is off', code: 'auth_not_configured' }),
  }));
  await page.goto(webURL);
  await page.getByText(authSentence).waitFor({ state: 'visible' });
  await page.getByText(setupSentence).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Try again' }).waitFor({ state: 'visible' });
  if (await page.getByRole('textbox', { name: 'Password' }).count()) throw new Error('the sign-in form is still visible');
  if (await page.getByText('auth is off').count()) throw new Error('raw auth text is visible');
  if (await page.getByText(sentence).count()) throw new Error('offline sentence replaced the sign-in notice');
  if ((await page.locator('a[href*="/setup"]').count()) > 0) throw new Error('setup screen links to /setup');
  await page.screenshot({ path: join(shotDir, 'web_auth_not_configured_390_light.png') });
  console.log('saved web_auth_not_configured_390_light.png');
  await context.close();
}

async function captureWebBusy(browser) {
  await resetPending();
  await seedProduct('Busy oats', '37339071');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    locale: 'en-US',
    timezoneId: 'America/Denver',
    baseURL: webURL,
  });
  const page = await context.newPage();
  await page.goto(webURL);
  await page.getByRole('textbox', { name: 'Barcode scanner input' }).waitFor({ state: 'visible' });
  const scanner = page.getByRole('textbox', { name: 'Barcode scanner input' });
  if (!(await page.getByText('Mode: stock_in').isVisible())) {
    await scanner.fill('STOCK_IN');
    await scanner.press('Enter');
    await page.getByText('Mode: stock_in').waitFor({ state: 'visible' });
  }
  await scanner.fill('37339071');
  await scanner.press('Enter');
  const card = page.getByRole('article', { name: /^Scan 37339071(,|$)/ });
  await card.waitFor({ state: 'visible' });
  await page.route('**/api/scans/**/commit', (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ error: busySentence, code: 'busy' }),
  }));
  await card.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByTestId('server-notice-banner').getByText(busySentence).waitFor({ state: 'visible' });
  const bannerBox = await page.getByTestId('server-notice-banner').boundingBox();
  const tabBox = await page.getByRole('tab', { name: 'Stock in' }).boundingBox();
  if (!bannerBox || !tabBox || bannerBox.top < tabBox.bottom - 1) {
    throw new Error('busy banner is not below the tabs');
  }
  if (await page.locator("[data-ui~='restock-toast']").count()) throw new Error('busy notice used a toast');
  await page.screenshot({ path: join(shotDir, 'web_busy_queue_390_light.png') });
  console.log('saved web_busy_queue_390_light.png');
  await context.close();
}

async function main() {
  const databasePath = join(tmpdir(), `stockbot-offline-shots-${process.pid}.db`);
  start(join(repoRoot, 'bin', 'stockbot-server'), [], {
    env: {
      DB_PATH: databasePath,
      ADDR: `127.0.0.1:${apiPort}`,
      DISABLE_EXTERNAL_PRODUCT_LOOKUP: 'true',
    },
  });
  start(nodeBin, [join(repoRoot, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(vitePort)], {
    cwd: join(repoRoot, 'frontend'),
    env: { VITE_API_PROXY_TARGET: apiURL },
  });
  await waitForOk(`${apiURL}/health`);
  await waitForOk(webURL);

  const browser = await chromium.launch({ headless: true });
  try {
    await captureWebStartup(browser);
    await captureWebAuth(browser);
    await captureWeb(browser);
    await captureWebBusy(browser);
  } finally {
    await browser.close();
  }
}

try {
  await main();
} finally {
  for (const child of children) child.kill('SIGTERM');
}
