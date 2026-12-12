import { expect, test } from '@playwright/test';

const credentials = { username: 'playwright-admin', password: 'playwright-password' };
const embeddedIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';
let originalConfig;

function button(id, name) {
  return { id, name, icon: '', iconData: embeddedIcon, links: { external: 'example.com/service', internal: 'http://service.local' } };
}

async function readConfig(page) {
  const response = await page.request.get('/api/config');
  expect(response.ok()).toBe(true);
  return (await response.json()).config;
}

async function openEditor(page) {
  await page.goto('/edit');
  await expect(page.locator('#editorPane')).toBeVisible();
}

async function toggleEdit(page) {
  await page.locator('.nav-edit-mode-toggle .mode-switch-label').click();
}

async function saveResponse(page, action) {
  const response = page.waitForResponse((item) => item.url().endsWith('/api/config') && item.request().method() === 'POST');
  await action();
  expect((await response).ok()).toBe(true);
}

async function dragHandle(page, handle, target, axis = 'y') {
  await target.scrollIntoViewIfNeeded();
  await handle.scrollIntoViewIfNeeded();
  const start = await handle.boundingBox();
  const end = await target.boundingBox();
  expect(start).not.toBeNull();
  expect(end).not.toBeNull();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2 + 8, { steps: 3 });
  await expect(page.locator('.sortable-ghost')).toHaveCount(1);
  await page.mouse.move(
    end.x + end.width * (axis === 'x' ? 0.9 : 0.5),
    end.y + end.height * (axis === 'y' ? 0.9 : 0.5),
    { steps: 20 }
  );
  await page.waitForTimeout(200);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  const bootstrap = await page.request.post('/api/auth/bootstrap', { data: credentials });
  const login = bootstrap.status() === 409 ? await page.request.post('/api/login', { data: credentials }) : bootstrap;
  expect(login.ok()).toBe(true);
  const { config, revision } = await (await page.request.get('/api/config')).json();
  originalConfig = config;
  const response = await page.request.post('/api/config', {
    data: { revision, config: {
      title: 'Editor boundary fixture',
      theme: { backgroundColor: '#0f172a', buttonColorMode: 'cycle-custom' },
      themePresets: [],
      dashboards: [
        { id: 'alpha', label: 'Alpha', enableInternalLinks: true, showLinkModeToggle: false, openLinksInNewTab: true, groups: [
          { id: 'source', title: 'Source', groupEnd: true, entries: [button('one', 'One'), button('two', 'Two'), button('three', 'Three')] },
          { id: 'target', title: 'Target', groupEnd: true, entries: [] }
        ] },
        { id: 'beta', label: 'Beta', groups: [{ id: 'other', title: 'Other', entries: [button('four', 'Four')] }] }
      ]
    } }
  });
  expect(response.ok()).toBe(true);
  // No external provider traffic is needed for these editor contracts.
  await page.route('**/api/icons/search?**', (route) => route.fulfill({ json: { groups: [] } }));
});

test.afterEach(async ({ page }) => {
  const login = await page.request.post('/api/login', { data: credentials });
  expect(login.ok()).toBe(true);
  const { revision } = await (await page.request.get('/api/config')).json();
  const response = await page.request.post('/api/config', { data: { config: originalConfig, revision } });
  expect(response.ok()).toBe(true);
});

test('direct edit cannot write after a load failure, including malformed success', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/config', route => {
    attempts += 1;
    return attempts === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: { config: null, revision: 'broken' } });
  });
  await page.goto('/edit');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.locator('#editorPane, #mainTabsList')).toHaveCount(0);
  expect(attempts).toBe(2);
  await page.unroute('**/api/config');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#pageTitleInput')).toHaveValue('Alpha');
});

test('two windows detect a conflict and retain the local draft', async ({ page, context }) => {
  await openEditor(page);
  const second = await context.newPage();
  await openEditor(second);
  await page.locator('#pageTitleInput').fill('Server title');
  await saveResponse(page, () => page.locator('#pageTitleInput').press('Enter'));
  const group = second.locator('.group-title-input').first();
  await group.fill('Local group');
  await group.press('Enter');
  await expect(second.getByRole('alert')).toContainText('changed in another window');
  await expect(group).toHaveValue('Local group');
  const download = second.waitForEvent('download');
  await second.getByRole('button', { name: 'Download my draft' }).click();
  expect((await download).suggestedFilename()).toContain('draft');
  const { dashboards } = await readConfig(page);
  expect([dashboards[0].label, dashboards[0].groups[0].title]).toEqual(['Server title', 'Source']);
  await second.close();
});

test('a late acknowledgement does not change a focused draft', async ({ page }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    if (route.request().method() === 'POST') await gate;
    await route.continue();
  });
  await openEditor(page);
  const title = page.locator('#pageTitleInput');
  await title.fill('First title');
  await title.press('Enter');
  await expect(page.locator('.save-state')).toHaveText('Saving…');
  await title.fill('Still typing');
  release();
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Still typing');
});

test('session expiry keeps pending edits for reauthentication without retrying a 401', async ({ page }) => {
  await openEditor(page);
  expect((await page.request.post('/api/logout')).ok()).toBe(true);
  const writes = [];
  page.on('response', r => {
    if (r.url().endsWith('/api/config') && r.request().method() === 'POST') writes.push(r.status());
  });
  const title = page.locator('#pageTitleInput');
  await title.fill('Recovered change');
  await title.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Log in again');
  await expect(title).toHaveValue('Recovered change');
  await page.locator('#loginUsername').fill(credentials.username);
  await page.locator('#loginPassword').fill(credentials.password);
  await saveResponse(page, () => page.getByRole('button', { name: 'Log In' }).click());
  await expect(page.locator('.save-state')).toHaveText('Saved');
  expect(writes).toEqual([401, 200]);
  expect((await readConfig(page)).dashboards[0].label).toBe('Recovered change');
});

test('mobile search across tabs opens only the single usable result', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.getByText('Target', { exact: true })).toHaveCount(0);
  const search = page.locator('#startpageSearchInput');
  await search.fill('Four');
  await expect(page.locator('.search-empty-state')).toBeVisible();
  await page.getByRole('button', { name: 'Search all tabs' }).click();
  await expect(page.getByRole('heading', { name: 'Beta / Other' })).toBeVisible();
  // Capture link activation without leaving the isolated fixture.
  await page.evaluate(() => document.addEventListener('click', event => {
    const link = event.target.closest('a.entry-button');
    if (link) {
      event.preventDefault();
      window.openedResult = [link.href, link.target];
    }
  }));
  await search.press('Enter');
  expect(await page.evaluate(() => window.openedResult)).toEqual(['https://example.com/service', '_blank']);
});

test('mobile editor fits 320px and reveals a restored tab even with read-only storage', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const snapshot = await (await page.request.get('/api/config')).json();
  const last = snapshot.config.dashboards[0];
  last.groups[0].entries[0].name = 'Duckduckgo';
  last.groups[0].entries[1].iconData = '';
  snapshot.config.dashboards.unshift(...Array.from({ length: 6 }, (_, index) =>
    ({ id: `workspace-${index}`, label: `Workspace ${index}`, groups: [] })));
  expect((await page.request.post('/api/config', { data: snapshot })).ok()).toBe(true);
  await page.addInitScript(() => {
    localStorage.setItem('homelabStartpageActiveTab', 'alpha');
    Storage.prototype.setItem = () => { throw new DOMException('Denied', 'QuotaExceededError'); };
  });
  await openEditor(page);
  await expect(page.getByRole('button', { name: 'Alpha', exact: true })).toBeInViewport({ ratio: 0.95 });
  await page.locator('#liveColorEditorToggleBtn').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(await page.locator('#pageTitleInput').evaluate(input =>
    input.offsetWidth <= input.parentElement.clientWidth)).toBe(true);
  expect(await page.locator('.entry-preview-button .entry-label').evaluateAll(labels =>
    labels.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
  const tab = page.getByRole('button', { name: 'Alpha', exact: true });
  await saveResponse(page, () => tab.press('Alt+ArrowLeft'));
  expect((await readConfig(page)).dashboards[5].label).toBe('Alpha');
  await page.getByRole('button', { name: 'Beta', exact: true }).click();
  await expect(page.locator('#pageTitleInput')).toHaveValue('Beta');
});

test('the icon picker checks uploads and the available request budget before saving', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Edit button One' }).click();
  const file = page.locator('#entryIconUpload');
  await file.setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
  await expect(page.getByRole('alert')).toContainText('2 MiB');
  await file.setInputFiles({ name: 'small.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(embeddedIcon.split(',')[1], 'base64') });
  await expect(page.locator('#entryIconInput')).toHaveValue('small.svg');
  await expect(page.locator('#entryModal')).toContainText('MiB remaining');
  await saveResponse(page, () => page.locator('#entrySaveBtn').click());
  expect((await readConfig(page)).dashboards[0].groups[0].entries[0].icon).toBe('small.svg');
});

test('navigation works without storage and failed logout leaves the session visible', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Denied', 'SecurityError'); }
  }));
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'One', exact: true })).toBeVisible();
  await toggleEdit(page);
  await expect(page.locator('#editorPane')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#startpageSearchInput')).toBeVisible();
  await page.goForward();
  await expect(page.locator('#editorPane')).toBeVisible();
  await page.route('**/api/logout', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.locator('#logoutBtn').click();
  await expect(page.getByRole('alert')).toContainText('Log out failed');
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByRole('button', { name: 'Retry log out' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('mobile editor isolates pending icons, keyboard focus and nested dialogs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/icons/search?**', route => route.fulfill({ json: {
    groups: [{ provider: 'iconify', items: [{ provider: 'iconify', name: 'Home', reference: 'lucide:home' }] }]
  } }));
  await page.route('**/api/icons/import', async route => {
    await gate;
    await route.fulfill({ json: { icon: 'wrong.svg', iconData: embeddedIcon } });
  });
  await openEditor(page);
  const first = page.getByRole('button', { name: 'Edit button One' });
  await first.focus();
  await first.press('Enter');
  await expect(page.locator('#entryNameInput')).toBeFocused();
  await page.locator('#entryDeleteBtn').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#groupActionModal')).toBeHidden();
  await expect(page.locator('#entryModal')).toBeVisible();
  await page.locator('#entryIconSearchInput').fill('home');
  await page.getByRole('button', { name: 'Use icon Home' }).click();
  await expect(page.locator('#entrySaveBtn')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();
  await page.getByRole('button', { name: 'Edit button Two' }).click();
  release();
  await expect(page.locator('#entrySaveBtn')).toBeEnabled();
  await expect(page.locator('#entryIconInput')).toHaveValue('');
  await page.keyboard.press('Escape');
  await saveResponse(page, () => first.press('Alt+Shift+ArrowDown'));
  await expect(page.locator('[data-group-id="target"] [data-button-id="one"]')).toBeVisible();
});

test('legacy presets migrate once and remain deleted after a round trip', async ({ page }) => {
  const { revision } = await (await page.request.get('/api/config')).json();
  const config = { dashboards: [{ label: 'Old', groups: [], themePresets: [{ name: 'Old colors', theme: {} }] }] };
  expect((await page.request.post('/api/config', { data: { config, revision } })).ok()).toBe(true);
  await openEditor(page);
  await page.locator('#liveColorEditorToggleBtn').click();
  await saveResponse(page, () => page.selectOption('#themePresetSelect', { label: 'Old colors' }));
  await saveResponse(page, () => page.getByRole('button', { name: 'Delete', exact: true }).click());
  await page.reload();
  await page.locator('#liveColorEditorToggleBtn').click();
  await expect(page.locator('#themePresetSelect option').filter({ hasText: 'Old colors' })).toHaveCount(0);
});

test('mobile search, link settings and active tab survive editing and reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page).toHaveTitle('Editor boundary fixture');
  const search = page.getByRole('searchbox', { name: 'Search buttons' });
  await expect(search).toBeFocused();
  const one = page.getByRole('link', { name: 'One', exact: true });
  await expect(one).toHaveAttribute('href', 'https://example.com/service');
  await page.locator('label[for="linkModeToggle"]').click();
  await expect(one).toHaveAttribute('href', 'http://service.local');
  await search.fill('One');
  await toggleEdit(page);
  await expect(page.locator('#editorPane')).toBeVisible();
  await saveResponse(page, () => page.locator('label[for="openLinksInNewTabCheckbox"]').click());
  await toggleEdit(page);
  await expect(search).toHaveValue('One');
  await expect(one).not.toHaveAttribute('target');
  await page.getByRole('button', { name: 'Beta', exact: true }).click();
  await expect(page.getByText('No buttons match your search.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Four', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Alpha', exact: true }).click();
  await expect(page.locator('#linkModeToggle')).toBeChecked();
  await expect(one).not.toHaveAttribute('target');
  expect((await readConfig(page)).dashboards[0].showLinkModeToggle).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test('tab, group and button modals preserve validation, cancellation and embedded icons', async ({ page }) => {
  await page.route('**/api/icons/import', (route) => route.fulfill({ json: {
    provider: 'iconify', name: 'Home', reference: 'lucide:home', icon: 'home.svg', iconData: embeddedIcon, license: 'ISC'
  } }));
  await page.route('**/api/icons/search?**', (route) => route.fulfill({ json: { groups: [{
    provider: 'iconify', label: 'Iconify', status: 'ready', items: [{ provider: 'iconify', name: 'Home', reference: 'lucide:home' }]
  }] } }));
  await openEditor(page);
  const action = page.locator('#groupActionModal');
  await page.getByRole('button', { name: 'Add group', exact: true }).click();
  await action.getByRole('button', { name: 'Add Group', exact: true }).click();
  await expect(action.getByRole('alert')).toHaveText('Group title cannot be empty.');
  await expect(action).toHaveClass(/is-active/);
  await action.getByRole('button', { name: 'Cancel' }).click();
  await expect(action).not.toHaveClass(/is-active/);

  await page.getByRole('button', { name: 'Add group', exact: true }).click();
  await page.locator('#groupActionModalTitleInput').fill('New group');
  await saveResponse(page, () => page.locator('#groupActionModalTitleInput').press('Enter'));
  const group = page.locator('#groupsEditor section').filter({ has: page.getByRole('button', { name: 'Drag to reorder group New group', exact: true }) });
  await group.getByRole('button', { name: 'Add button', exact: true }).click();
  await page.locator('#entryNameInput').fill('New button');
  await page.locator('#entryExternalUrlInput').fill('example.org');
  await page.locator('#entryIconSearchInput').fill('home');
  await page.getByRole('button', { name: 'Use icon Home' }).click();
  await saveResponse(page, () => page.locator('#entrySaveBtn').click());
  await group.getByRole('button', { name: 'Edit button New button', exact: true }).click();
  await expect(page.locator('#entryIconPreview img')).toHaveAttribute('src', embeddedIcon);
  await page.locator('#entryNameInput').fill('Renamed button');
  await saveResponse(page, () => page.locator('#entrySaveBtn').click());
  await group.getByRole('button', { name: 'Edit button Renamed button', exact: true }).click();
  await page.locator('#entryDeleteBtn').click();
  await action.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#entryModal')).toHaveClass(/is-active/);
  await page.locator('#entryDeleteBtn').click();
  await saveResponse(page, () => action.getByRole('button', { name: 'Delete Button', exact: true }).click());
  await expect(page.locator('#entryModal')).not.toHaveClass(/is-active/);
  await group.getByRole('button', { name: 'Delete group', exact: true }).click();
  await saveResponse(page, () => action.getByRole('button', { name: 'Delete Group', exact: true }).click());
  await expect(group).toHaveCount(0);

  await page.getByRole('link', { name: 'Add tab', exact: true }).click();
  await page.locator('#groupActionModalTitleInput').fill('Extra tab');
  await saveResponse(page, () => action.getByRole('button', { name: 'Add Tab', exact: true }).click());
  await expect(page.locator('#pageTitleInput')).toHaveValue('Extra tab');
  await page.locator('#deleteDashboardBtn').click();
  await saveResponse(page, () => action.getByRole('button', { name: 'Delete Tab', exact: true }).click());
  await expect(page.locator('#pageTitleInput')).toHaveValue('Alpha');
  await page.reload();
  await expect(page.locator('#groupsEditor [data-group-sort-item]')).toHaveCount(2);
  expect((await readConfig(page)).dashboards.map((tab) => tab.id)).toEqual(['alpha', 'beta']);
});

test('theme previews, custom presets and per-group colors use the saved configuration', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Show theme editor' }).click();
  const name = page.locator('.theme-save-row input');
  await expect(name).toHaveValue('Custom theme 1');
  await name.fill('Unsubmitted draft');
  await saveResponse(page, () => page.locator('#themePresetSelect').selectOption('builtin-paper-ink'));
  await expect(name).toHaveValue('Unsubmitted draft');
  await toggleEdit(page);
  await toggleEdit(page);
  await page.getByRole('button', { name: 'Show theme editor' }).click();
  await expect(name).toHaveValue('Custom theme 1');
  await saveResponse(page, () => page.locator('#themePresetSelect').selectOption('builtin-paper-ink'));
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f8fafc');
  await name.fill('Boundary theme');
  await saveResponse(page, () => page.getByRole('button', { name: 'Save preset' }).click());
  const preset = (await readConfig(page)).themePresets[0];
  await saveResponse(page, () => page.locator('#themeButtonColorModeSelect').selectOption('solid-per-group'));
  const color = page.getByRole('textbox', { name: 'Button color code for group Source', exact: true });
  await color.fill('#123456');
  await saveResponse(page, () => color.press('Enter'));
  await expect(page.getByRole('button', { name: 'Edit button One', exact: true })).toHaveCSS('background-color', 'rgb(18, 52, 86)');
  await page.locator('#mainTabsList a').filter({ hasText: 'Beta' }).click();
  await expect(name).toHaveValue('Boundary theme');
  await toggleEdit(page);
  await toggleEdit(page);
  await page.getByRole('button', { name: 'Show theme editor' }).click();
  await expect(name).toHaveValue('Boundary theme');
  await saveResponse(page, () => page.locator('#themePresetSelect').selectOption(preset.id));
  // Removing a preset leaves the applied theme in place.
  await saveResponse(page, () => page.getByRole('button', { name: 'Delete', exact: true }).click());
  expect((await readConfig(page)).theme.backgroundColor).toBe('#f8fafc');
  expect((await readConfig(page)).themePresets).toEqual([]);
  await page.reload();
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f8fafc');
});

test('real drag handles persist desktop tab/group and mobile button/cross-group ordering', async ({ page }) => {
  await openEditor(page);
  await dragHandle(page, page.getByLabel('Drag to reorder tab Alpha'), page.locator('#mainTabsList li').filter({ hasText: 'Beta' }), 'x');
  await expect.poll(async () => (await readConfig(page)).dashboards.map((tab) => tab.id)).toEqual(['beta', 'alpha']);
  await dragHandle(page, page.getByLabel('Drag to reorder group Source'), page.locator('#groupsEditor [data-group-id="target"][data-group-sort-item]'));
  await expect.poll(async () => (await readConfig(page)).dashboards[1].groups.map((group) => group.id)).toEqual(['target', 'source']);
  await page.setViewportSize({ width: 390, height: 844 });
  await dragHandle(page, page.getByLabel('Drag to reorder button One', { exact: true }), page.locator('[data-button-id="three"]'));
  await expect.poll(async () => (await readConfig(page)).dashboards[1].groups[1].entries.map((entry) => entry.id)).toEqual(['two', 'three', 'one']);
  await dragHandle(page, page.getByLabel('Drag to reorder button One', { exact: true }), page.locator('[data-button-sort-container][data-group-id="target"]'));
  await expect.poll(async () => (await readConfig(page)).dashboards[1].groups[0].entries.map((entry) => entry.id)).toEqual(['one']);
  await page.reload();
  await expect(page.locator('#groupsEditor [data-group-sort-item]').first()).toHaveAttribute('data-group-id', 'target');
  await expect(page.locator('[data-button-sort-container][data-group-id="source"] [data-button-id]')).toHaveCount(2);
  await expect(page.locator('[data-button-sort-container][data-group-id="target"] [data-button-id]')).toHaveCount(1);
});

test('failed saves retain edits and block exit and logout until retry succeeds', async ({ page }) => {
  let fail = true;
  let logoutRequests = 0;
  page.on('request', (request) => { if (request.url().endsWith('/api/logout')) logoutRequests += 1; });
  await page.route('**/api/config', (route) => route.request().method() === 'POST' && fail
    ? route.fulfill({ status: 503, json: { message: 'Offline' } })
    : route.continue());
  await openEditor(page);
  const title = page.locator('#pageTitleInput');
  await title.fill('Still pending');
  await title.press('Enter');
  await expect(page.locator('#messageBox')).toHaveText('Failed to update tab title.');
  await toggleEdit(page);
  await expect(page.locator('#messageBox')).toHaveText('Failed to save changes. Edit mode remains open.');
  await expect(page).toHaveURL(/\/edit$/);
  await expect(title).toHaveValue('Still pending');
  await page.getByRole('button', { name: 'Log Out' }).click();
  await expect(page.locator('#messageBox')).toHaveText('Failed to save changes. Log out cancelled.');
  expect(logoutRequests).toBe(0);
  fail = false;
  await toggleEdit(page);
  await expect(page).toHaveURL(/\/$/);
  expect((await readConfig(page)).dashboards[0].label).toBe('Still pending');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Still pending', exact: true })).toBeVisible();
});

test('login and account UI follow native session state across mode switches', async ({ page }) => {
  await page.request.post('/api/logout', { data: {} });
  await page.goto('/edit');
  await expect(page.locator('#loginView')).toBeVisible();
  await page.locator('#loginUsername').fill(credentials.username);
  await page.locator('#loginPassword').fill('wrong-password');
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await expect(page.locator('#messageBox')).toHaveClass(/is-danger/);
  await expect(page.locator('#editorPane')).toHaveCount(0);
  await page.locator('#loginPassword').fill(credentials.password);
  await page.getByRole('button', { name: 'Log In', exact: true }).click();
  await expect(page.locator('#editorPane')).toBeVisible();
  await page.locator('#accountLinkBtn').click();
  await expect(page.locator('#currentUsername')).toHaveValue(credentials.username);
  await page.locator('#newUsername').fill('temporary-editor');
  await page.locator('#usernameCurrentPassword').fill(credentials.password);
  await page.getByRole('button', { name: 'Update Username' }).click();
  await expect(page.locator('#currentUsername')).toHaveValue('temporary-editor');
  await page.reload();
  await expect(page.locator('#editorPane')).toBeVisible();
  await page.locator('#accountLinkBtn').click();
  await expect(page.locator('#currentUsername')).toHaveValue('temporary-editor');
  await page.locator('#newUsername').fill(credentials.username);
  await page.locator('#usernameCurrentPassword').fill(credentials.password);
  await page.getByRole('button', { name: 'Update Username' }).click();
  await expect(page.locator('#currentUsername')).toHaveValue(credentials.username);
  await page.locator('#accountCloseBtn').click();
  await page.getByRole('button', { name: 'Log Out' }).click();
  await expect(page).toHaveURL(/\/$/);
  await toggleEdit(page);
  await expect(page.locator('#loginView')).toBeVisible();
});

test('an unavailable session API reports failure and can be retried by re-entering edit mode', async ({ page }) => {
  let fail = true;
  await page.route('**/api/auth/status', (route) => fail
    ? route.fulfill({ status: 503, json: { message: 'Offline' } })
    : route.continue());
  await page.goto('/edit');
  await expect(page.locator('#messageBox')).toHaveText('Admin API unavailable. Check backend service.');
  await expect(page.locator('#editorPane')).toHaveCount(0);
  await toggleEdit(page);
  fail = false;
  await toggleEdit(page);
  await expect(page.locator('#editorPane')).toBeVisible();
});

test('required password setup opens its account UI and completion closes it', async ({ page }) => {
  await page.route('**/api/auth/status', (route) => route.fulfill({ json: {
    authenticated: true, username: credentials.username, mustChangePassword: true
  } }));
  await page.route('**/api/auth/change-password', (route) => route.fulfill({ json: { mustChangePassword: false } }));
  await openEditor(page);
  await expect(page.locator('#accountPane')).toHaveClass(/is-active/);
  await expect(page.locator('#accountSetupNotice')).toBeVisible();
  await expect(page.locator('#accountLinkBtn')).toHaveText('Close Setup');
  await page.locator('#currentPassword').fill(credentials.password);
  await page.locator('#newPassword').fill('updated-password');
  await page.locator('#confirmPassword').fill('updated-password');
  await page.getByRole('button', { name: 'Update Password', exact: true }).click();
  await expect(page.locator('#accountPane')).not.toHaveClass(/is-active/);
  await expect(page.locator('#accountSetupNotice')).toBeHidden();
  await expect(page.locator('#accountLinkBtn')).toHaveClass(/is-link/);
});
