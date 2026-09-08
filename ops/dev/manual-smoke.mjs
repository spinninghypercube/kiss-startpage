// Run only while DASH_DEV_AUTOAUTH=0 in the CT193 dev API unit.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { request } from '../../frontend-svelte/node_modules/@playwright/test/index.mjs';
const base = 'https://dev-kiss.3ld.nl';
const context = await request.newContext({ ignoreHTTPSErrors: true });
try {
  let response;
  for (let attempt = 0; attempt < 30; attempt++) {
    response = await context.get(base + '/api/auth/status');
    if (response.status() !== 502) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert.equal((await response.json()).authenticated, false);
  const config = await context.get(base + '/api/config');
  assert.equal(config.status(), 200);
  assert.equal(config.headers()['set-cookie'], undefined);
  assert.equal((await context.storageState()).cookies.length, 0);
  const login = JSON.parse(await fs.readFile('/var/lib/dev-previews/kiss/login.json', 'utf8'));
  const authenticated = await context.post(base + '/api/login', { data: login, headers: { origin: base } });
  assert.equal(authenticated.status(), 200);
  const session = (await context.storageState()).cookies.find((cookie) => cookie.name === 'dash_session');
  assert.ok(session?.secure && session.httpOnly);
  assert.equal((await (await context.get(base + '/api/auth/status')).json()).authenticated, true);
  assert.equal((await context.post(base + '/api/logout', { headers: { origin: 'https://foreign.3ld.nl' } })).status(), 403);
  assert.equal((await context.post(base + '/api/logout', { headers: { origin: base } })).status(), 200);
  assert.equal((await (await context.get(base + '/api/auth/status')).json()).authenticated, false);
  console.log('KISS manual switch: no auto session, stable private fallback native login/logout, Secure cookie and Origin guard passed.');
} finally { await context.dispose(); }
