import { expect, test } from '@playwright/test';

async function openHomelab(page) {
  await page.getByRole('button', { name: 'Homelab' }).click();
  await expect(page.locator('[data-group-id="group-arr-stack"]')).toBeVisible();
  await expect(page.locator('[data-group-id="group-arr-stack"] [data-button-id]')).toHaveCount(8);
}

async function authenticateEditor(page) {
  const credentials = { username: 'playwright-admin', password: 'playwright-password' };
  const bootstrap = await page.request.post('/api/auth/bootstrap', { data: credentials });
  const response = bootstrap.status() === 409
    ? await page.request.post('/api/login', { data: credentials })
    : bootstrap;
  expect(response.ok()).toBe(true);
}

test('all Homelab groups survive repeated Brave/Chromium reloads', async ({ page }) => {
  await page.goto('/');
  await openHomelab(page);

  for (let attempt = 0; attempt < 25; attempt += 1) {
    await page.reload();
    await expect(page.locator('#startpageContent [data-group-id]')).toHaveCount(7);
    await expect(page.locator('[data-group-id="group-arr-stack"]')).toBeVisible();
    await expect(page.locator('[data-group-id="group-arr-stack"] [data-button-id]')).toHaveCount(8);
  }
});

test('all groups survive repeated tab switches', async ({ page }) => {
  await page.goto('/');

  for (let attempt = 0; attempt < 25; attempt += 1) {
    await openHomelab(page);
    await page.getByRole('button', { name: 'Frequent' }).click();
    await expect(page.locator('#startpageContent [data-group-id]')).toHaveCount(7);
  }
});

test('the startpage filters buttons as the search query changes', async ({ page }) => {
  await page.goto('/');

  const search = page.getByRole('searchbox', { name: 'Search buttons' });
  await expect(search).toBeVisible();
  await expect(search).toHaveAttribute('placeholder', 'Search buttons by name...');
  await expect(search).toBeFocused();
  await search.pressSequentially('BUTTON 1.1');
  await expect(page.locator('#startpageContent [data-group-id]')).toHaveCount(1);
  await expect(page.locator('#startpageContent [data-button-id]')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Button 1.1' })).toBeVisible();

  await search.fill('not configured');
  await expect(page.getByText('No buttons match your search.')).toBeVisible();
  await expect(page.locator('#startpageContent [data-group-id]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(page.getByRole('button', { name: 'Clear search' })).toHaveCount(0);
  await expect(page.locator('#startpageContent [data-group-id]')).toHaveCount(7);
  await expect(page.locator('#startpageContent [data-button-id]')).toHaveCount(26);
});

test('delayed saves cannot overwrite a newer editor change', async ({ page }) => {
  await authenticateEditor(page);
  let saveCount = 0;
  await page.route('**/api/config', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    saveCount += 1;
    if (saveCount === 1) {
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    await route.continue();
  });

  await page.goto('/edit');
  await expect(page.getByRole('button', { name: 'Log Out' })).toBeVisible();
  const title = page.locator('#pageTitleInput');
  await title.fill('Delayed first title');
  await title.press('Enter');
  await title.fill('Newest title wins');
  await title.press('Enter');

  await expect.poll(() => saveCount).toBe(2);
  await page.reload();
  await expect(title).toHaveValue('Newest title wins');
});

test('an API failure shows Retry and never renders demo data', async ({ page }) => {
  let failConfig = true;
  await page.route('**/api/config', async (route) => {
    if (failConfig) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'temporary failure' })
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await expect(page.getByText('The startpage configuration could not be loaded.')).toBeVisible();
  await expect(page.locator('[data-group-id]')).toHaveCount(0);

  failConfig = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await openHomelab(page);
  await expect(page.locator('#startpageContent [data-group-id]')).toHaveCount(7);
});

test('the editor searches enabled providers without dropdowns and persists the selection', async ({ page }) => {
  await authenticateEditor(page);
  await page.route('**/api/icons/import', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        provider: 'iconify',
        name: 'Home',
        reference: 'lucide:home',
        icon: 'lucide-home.svg',
        iconData: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=',
        license: 'ISC'
      })
    });
  });
  await page.route('**/api/icons/search?**', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (!requestUrl.searchParams.get('q') && requestUrl.searchParams.get('externalUrl')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          query: '',
          enabledProviders: ['iconify', 'selfhst', 'website'],
          groups: [{
            provider: 'website',
            label: 'Website icon',
            status: 'ready',
            message: 'Found 1 icon(s).',
            items: [{
              provider: 'website',
              source: 'website',
              name: 'example.com',
              reference: 'https://example.com/favicon.ico',
              category: 'Website icon',
              previewUrl: ''
            }]
          }]
        })
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: 'home',
        enabledProviders: ['iconify', 'selfhst'],
        groups: [
          {
            provider: 'iconify',
            label: 'Iconify',
            status: 'ready',
            message: 'Found 1 icon(s).',
            items: [{
              provider: 'iconify',
              source: 'iconify-lucide',
              name: 'Home',
              reference: 'lucide:home',
              category: 'Lucide',
              license: 'ISC',
              previewUrl: ''
            }]
          },
          {
            provider: 'selfhst',
            label: 'selfh.st/icons',
            status: 'empty',
            message: 'No icons found.',
            items: []
          }
        ]
      })
    });
  });

  await page.goto('/edit');
  await expect(page.getByRole('button', { name: 'Log Out' })).toBeVisible();
  await page.getByRole('button', { name: 'Add button' }).first().click();
  await expect(page.locator('#entryIconSearchStatus')).toHaveText('Enter at least 2 characters, or enter a URL for its website icon.');
  await expect(page.locator('#entryIconSearchResults .icon-search-group')).toHaveCount(0);
  await expect(page.getByText('No icons found.', { exact: true })).toHaveCount(0);
  await expect(page.locator('.icon-provider-option')).toHaveCount(6);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.getByRole('button', { name: 'Edit button Button 1.1' }).click();

  await expect(page.locator('#entryIconProviderSelect')).toHaveCount(0);
  await expect(page.locator('#entryIconCollectionSelect')).toHaveCount(0);
  const providerOptions = page.locator('.icon-provider-option');
  await expect(providerOptions).toHaveCount(6);
  await expect(providerOptions).toContainText([
    'Iconify 14 collections',
    'selfh.st/icons',
    'Dashboard Icons',
    'Local icons',
    'Website icon',
    'Wikimedia Commons'
  ]);

  const wikimedia = providerOptions.filter({ hasText: 'Wikimedia Commons' }).locator('input');
  await page.getByText('Icon sources and filename').click();
  const preferenceResponse = page.waitForResponse((response) =>
    response.url().endsWith('/api/icons/preferences') && response.request().method() === 'POST'
  );
  await wikimedia.uncheck();
  expect((await preferenceResponse).ok()).toBe(true);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Edit button Button 1.1' }).click();
  await expect(providerOptions.filter({ hasText: 'Wikimedia Commons' }).locator('input')).not.toBeChecked();

  await page.locator('#entryExternalUrlInput').fill('example.com/service');
  await page.locator('#entryIconSearchInput').focus();
  await expect(page.locator('.icon-search-group').filter({ hasText: 'Website icon' })).toBeVisible();
  await page.locator('#entryIconSearchInput').fill('home');
  await expect(page.locator('.icon-search-group').filter({ hasText: 'Iconify' })).toContainText('lucide:home · Lucide · ISC');
  await expect(page.locator('.icon-search-group').filter({ hasText: 'selfh.st/icons' })).toHaveCount(0);
  await expect(page.locator('.icon-search-group')).toHaveCount(1);
  const groupStyles = await page.locator('.icon-search-group').evaluate((element) => {
    const group = getComputedStyle(element);
    const container = getComputedStyle(element.parentElement);
    return {
      borderWidth: group.borderTopWidth,
      backgroundColor: group.backgroundColor,
      maxHeight: container.maxHeight,
      overflowY: container.overflowY
    };
  });
  expect(groupStyles).toEqual({
    borderWidth: '0px',
    backgroundColor: 'rgba(0, 0, 0, 0)',
    maxHeight: 'none',
    overflowY: 'visible'
  });

  const homeIcon = page.getByRole('button', { name: 'Use icon Home' });
  await homeIcon.click();
  await expect(homeIcon).toHaveAttribute('aria-pressed', 'true');
  await expect(homeIcon).toHaveClass(/is-selected/);
  await expect(homeIcon).toContainText('✓ Selected');
  await expect(page.locator('#entryIconSearchStatus')).toHaveText('Selected Home. Click Save to store it in this button.');

  await page.locator('#entryIconSearchInput').fill('home ');
  await expect(homeIcon).toHaveAttribute('aria-pressed', 'true');
});

test('all built-in themes keep tab and settings text legible', async ({ page }) => {
  await authenticateEditor(page);
  await page.goto('/edit');
  await page.locator('#liveColorEditorToggleBtn').click();
  await page.addStyleTag({ content: '* { transition: none !important }' });
  const presets = await page.locator('#themePresetSelect option[value^="builtin-"]').evaluateAll(list => list.map(el => el.value));
  expect(presets.length).toBeGreaterThan(0);
  for (const id of presets) {
    await page.selectOption('#themePresetSelect', id);
    const tab = page.locator('#mainTabsList li:not(.is-active, .add-tab) a').first();
    await tab.focus();
    const contrast = (element, background) => element.evaluate((el, selector) => {
      function luminance(rgb) {
        const [r, g, b] = rgb.match(/\d+/g).map(Number).map(value => value / 255)
          .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const text = luminance(getComputedStyle(el).color);
      const bg = luminance(getComputedStyle(selector ? el.closest(selector) : el).backgroundColor);
      return (Math.max(text, bg) + 0.05) / (Math.min(text, bg) + 0.05);
    }, background);
    expect(await contrast(page.locator('.mode-switch-plain .mode-switch-label').first(), '.startpage-settings-box'), id).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(page.locator('#mainTabsList li.is-active a')), id).toBeGreaterThanOrEqual(4.5);
    expect(await contrast(tab), id).toBeGreaterThanOrEqual(4.5);
    await tab.hover();
    expect(await contrast(tab), id).toBeGreaterThanOrEqual(4.5);
  }
});

test('admin action buttons follow light and dark theme presets', async ({ page }) => {
  await authenticateEditor(page);
  await page.goto('/edit');
  await expect(page.getByRole('button', { name: 'Log Out' })).toBeVisible();
  await page.getByRole('button', { name: 'Show theme editor' }).click();

  await page.locator('#themePresetSelect').selectOption('builtin-paper-ink');
  await page.getByRole('button', { name: 'Edit button Button 1.1' }).click();
  const paperStyles = await page.evaluate(() => ({
    cancelBg: getComputedStyle(document.querySelector('#entryCancelBtn')).backgroundColor,
    cancelText: getComputedStyle(document.querySelector('#entryCancelBtn')).color,
    saveBg: getComputedStyle(document.querySelector('#entrySaveBtn')).backgroundColor,
    saveText: getComputedStyle(document.querySelector('#entrySaveBtn')).color,
    deleteBg: getComputedStyle(document.querySelector('#entryDeleteBtn')).backgroundColor
  }));
  expect(paperStyles).toEqual({
    cancelBg: 'rgb(201, 207, 216)',
    cancelText: 'rgb(15, 23, 42)',
    saveBg: 'rgb(15, 23, 42)',
    saveText: 'rgb(248, 250, 252)',
    deleteBg: 'rgb(220, 38, 38)'
  });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.locator('#themePresetSelect').selectOption('builtin-sunset-control');
  await page.getByRole('button', { name: 'Edit button Button 1.1' }).click();
  const sunsetStyles = await page.evaluate(() => ({
    cancelBg: getComputedStyle(document.querySelector('#entryCancelBtn')).backgroundColor,
    cancelText: getComputedStyle(document.querySelector('#entryCancelBtn')).color,
    saveBg: getComputedStyle(document.querySelector('#entrySaveBtn')).backgroundColor,
    saveText: getComputedStyle(document.querySelector('#entrySaveBtn')).color
  }));
  expect(sunsetStyles).toEqual({
    cancelBg: 'rgb(68, 49, 79)',
    cancelText: 'rgb(248, 250, 252)',
    saveBg: 'rgb(249, 115, 22)',
    saveText: 'rgb(31, 10, 4)'
  });
});
