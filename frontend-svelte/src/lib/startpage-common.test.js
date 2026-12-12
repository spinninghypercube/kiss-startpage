import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeConfig } from './config.js';
import { api } from './api.js';
import { decorateGroups, resolveLink } from './startpage-common.js';
import { applyBrowserThemeColor, contrastBorder, deriveEditModeColors, nextThemePresetName } from './theme.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('normalizeConfig', () => {
  it('migrates only absent presets and creates stable identifiers', () => {
    const source = { dashboards: [{ groups: [], themePresets: [{ name: 'Legacy', theme: {} }] }] };
    const config = normalizeConfig(source);
    expect(config.themePresets[0].name).toBe('Legacy');
    expect(normalizeConfig(source)).toEqual(config);
    expect(normalizeConfig({ ...config, themePresets: [] }).themePresets).toEqual([]);
    expect(() => normalizeConfig(null)).toThrow();
    expect(() => normalizeConfig({ dashboards: [{}] })).toThrow();
  });

  it('preserves complete global and saved theme colors', () => {
    const theme = {
      backgroundColor: '#050709',
      tabHoverColor: '#1b2329',
      groupBorderColor: '#293138'
    };
    const normalized = normalizeConfig({
      title: 'Theme fixture',
      theme,
      themePresets: [{ id: 'theme-brand', name: 'Brand', theme }],
      dashboards: [{ id: 'default', label: 'Default', groups: [] }]
    });

    expect(normalized.theme).toMatchObject(theme);
    expect(normalized.themePresets[0].theme).toMatchObject(theme);
  });

  it('preserves every group and repairs duplicate group and button IDs', () => {
    const groups = Array.from({ length: 7 }, (_, groupIndex) => ({
      id: groupIndex < 2 ? 'duplicate-group' : `group-${groupIndex}`,
      title: groupIndex === 4 ? 'Arr-stack' : `Group ${groupIndex + 1}`,
      entries: Array.from({ length: groupIndex === 4 ? 8 : 3 }, (_, entryIndex) => ({
        id: entryIndex === 0 ? 'duplicate-button' : `button-${groupIndex}-${entryIndex}`,
        name: `Button ${groupIndex + 1}.${entryIndex + 1}`,
        links: { external: `https://example.com/${groupIndex}/${entryIndex}` }
      }))
    }));

    const normalized = normalizeConfig({
      title: 'Reliability fixture',
      dashboards: [{ id: 'homelab', label: 'Homelab', groups }]
    });

    const normalizedGroups = normalized.dashboards[0].groups;
    expect(normalizedGroups).toHaveLength(7);
    expect(normalizedGroups.find((group) => group.title === 'Arr-stack').entries).toHaveLength(8);

    const groupIDs = normalizedGroups.map((group) => group.id);
    expect(new Set(groupIDs).size).toBe(groupIDs.length);

    const buttonIDs = normalizedGroups.flatMap((group) => group.entries.map((entry) => entry.id));
    expect(new Set(buttonIDs).size).toBe(buttonIDs.length);
  });
});

it('distinguishes a host and port from explicit schemes and relative paths', () => {
  expect(resolveLink('example.org:8443/path')).toBe('https://example.org:8443/path');
  expect(resolveLink('localhost:3000')).toBe('https://localhost:3000');
  expect(resolveLink('nas.local:8080', 'internal')).toBe('http://nas.local:8080');
  expect(resolveLink('nas', 'internal')).toBe('http://nas');
  expect(resolveLink('example.com:99999')).toBe('');
  expect(resolveLink('192.168.10.45:8080', 'internal')).toBe('http://192.168.10.45:8080');
  for (const link of ['../test', '/folder', '#section', 'tel:1234', 'mailto:test@example.org', 'https://nas:8080']) {
    expect(resolveLink(link, 'internal')).toBe(link);
  }
});

describe('applyBrowserThemeColor', () => {
  it('updates Safari theme metadata with a normalized active background', () => {
    const meta = { setAttribute: vi.fn() };
    const documentObject = { querySelector: vi.fn(() => meta) };

    expect(applyBrowserThemeColor('#00CBE5', documentObject)).toBe('#00cbe5');
    expect(documentObject.querySelector).toHaveBeenCalledWith('meta[name="theme-color"]');
    expect(meta.setAttribute).toHaveBeenCalledWith('content', '#00cbe5');
  });

  it('falls back to the default page color for invalid values', () => {
    expect(applyBrowserThemeColor('not-a-color', { querySelector: () => null })).toBe('#0f172a');
  });
});

describe('editor presentation', () => {
  it('decorates original entries with global colors and embedded-icon precedence', () => {
    const first = { id: 'first', icon: 'first.svg', iconData: 'data:image/svg+xml;base64,fixture' };
    const second = { id: 'second', icon: 'second.svg' };
    const groups = decorateGroups({ buttonColorMode: 'solid-all', groups: [
      { id: 'one', entries: [first] }, { id: 'empty', entries: [] }, { id: 'two', entries: [second] }
    ] }, { buttonColorMode: 'cycle-custom', buttonCycleHueStep: 25 });
    expect(groups).toHaveLength(3);
    expect(groups[0].entries[0].entry).toBe(first);
    expect(groups[0].entries[0].iconSrc).toBe(first.iconData);
    expect(groups[0].entries[0].color.base).toBe('hsl(0, 70%, 74%)');
    expect(groups[2].entries[0].color.base).toBe('hsl(25, 70%, 74%)');
    expect(groups[2].entries[0].iconSrc).toBe('icons/second.svg');
  });

  it('keeps swatch contrast and unique custom preset naming unchanged', () => {
    expect(contrastBorder('#fff')).toBe('#000000');
    expect(contrastBorder('#123456')).toBe('#ffffff');
    expect(nextThemePresetName([{ name: ' custom THEME 1 ' }, { name: 'Custom theme 3' }])).toBe('Custom theme 2');
  });
});

describe('getConfig', () => {
  it('retries the API once and succeeds without loading the demo config', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('temporary failure', { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            revision: 'loaded',
            config: {
              title: 'Recovered',
              dashboards: [{ id: 'home', label: 'Home', groups: [] }]
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const resultPromise = api.getConfig();
    await vi.advanceTimersByTimeAsync(300);
    const result = await resultPromise;

    expect(result.config.title).toBe('Recovered');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([path]) => path === '/api/config')).toBe(true);
  });

  it('rejects after two API failures instead of showing demo data', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('unavailable', { status: 503 }));

    const resultPromise = api.getConfig();
    const capturedError = resultPromise.catch((error) => error);
    await vi.advanceTimersByTimeAsync(300);
    expect((await capturedError).message).toContain('unavailable');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([path]) => path === '/api/config')).toBe(true);
  });
});

describe('deriveEditModeColors', () => {
  it('derives neutral and primary controls from both light and dark themes', () => {
    const paper = deriveEditModeColors({
      backgroundColor: '#f8fafc',
      groupBackgroundColor: '#e2e8f0',
      textColor: '#0f172a',
      buttonTextColor: '#ffffff',
      tabColor: '#cbd5e1',
      activeTabColor: '#0f172a',
      tabTextColor: '#0f172a',
      activeTabTextColor: '#f8fafc',
      groupBorderColor: '#cbd5e1'
    });
    const sunset = deriveEditModeColors({
      backgroundColor: '#1f1027',
      groupBackgroundColor: '#2c1637',
      textColor: '#fae8ff',
      buttonTextColor: '#240f2d',
      tabColor: '#4a1d5d',
      activeTabColor: '#f97316',
      tabTextColor: '#f5d0fe',
      activeTabTextColor: '#1f0a04',
      groupBorderColor: '#4a1d5d'
    });

    expect(paper['--admin-button-bg']).not.toBe(sunset['--admin-button-bg']);
    expect(paper['--admin-button-primary-bg']).toBe('#0f172a');
    expect(paper['--admin-button-primary-text']).toBe('#f8fafc');
    expect(sunset['--admin-button-primary-bg']).toBe('#f97316');
    expect(sunset['--admin-button-primary-text']).toBe('#1f0a04');
  });
});
