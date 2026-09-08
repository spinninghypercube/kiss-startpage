// Explicit CT193-only browser check. No production URLs or data.
import assert from 'node:assert/strict';
import { chromium } from '../../frontend-svelte/node_modules/@playwright/test/index.mjs';

const base = 'https://dev-kiss.3ld.nl';
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const denied = await context.request.post(base + '/api/config', { data: {}, headers: { origin: base } });
  assert.equal(denied.status(), 401);
  assert.equal((await context.cookies()).length, 0);
  const page = await context.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });
  const status = await page.evaluate(async () => (await fetch('/api/auth/status')).json());
  assert.equal(status.authenticated, true);
  assert.equal(status.username, 'dev');
  const cookie = (await context.cookies()).find((entry) => entry.name === 'dash_session');
  assert.ok(cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Strict');
  const original = await page.evaluate(async () => (await fetch('/api/config')).json());
  // Native authenticated no-op save verifies actual GUI write authorization.
  const save = await page.evaluate(async (config) => (await fetch('/api/config', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config })
  })).status, original.config);
  assert.equal(save, 200);
  for (const origin of ['', 'https://foreign.3ld.nl', 'http://dev-kiss.3ld.nl']) {
    const response = await context.request.post(base + '/api/config', {
      data: {}, headers: origin ? { origin } : {}
    });
    assert.equal(response.status(), 403);
  }
  const direct = await context.request.get('http://192.168.68.161:5180/api/auth/status', {
    headers: { host: 'dev-kiss.3ld.nl', 'x-forwarded-proto': 'https', 'x-kiss-dev-proxy-peer': '192.168.68.86' }
  });
  assert.equal((await direct.json()).authenticated, false);
  const plain = await context.request.get('http://dev-kiss.3ld.nl/api/auth/status', { maxRedirects: 0 });
  assert.equal(plain.status(), 200);
  assert.equal((await plain.json()).authenticated, false);
  console.log('KISS HTTPS browser: native dev session, Secure cookie, no-op GUI save, foreign/missing-Origin 403, unauthenticated mutation 401, direct peer spoof and HTTP denied.');
  // Serve a local test document at the exact parent origin; the iframe itself
  // still loads the real NPM preview. No OpenChamber server state is changed.
  const framePage = await context.newPage();
  const frameURL = 'https://openchamber.3ld.nl/__dev_frame_test';
  await framePage.route(frameURL, (route) => route.fulfill({
    contentType: 'text/html', body: '<iframe src="' + base + '"></iframe>'
  }));
  await framePage.goto(frameURL);
  const frame = framePage.frameLocator('iframe');
  await frame.locator('body').waitFor({ state: 'visible' });
  assert.equal(await frame.locator('body').evaluate(() => location.pathname), '/');
  console.log('Exact OpenChamber-origin iframe loaded the native preview.');
  await context.close();
} finally { await browser.close(); }
