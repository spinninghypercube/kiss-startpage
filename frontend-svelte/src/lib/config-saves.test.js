import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConfigSaves } from './config-saves.js';
import { normalizeConfig } from './config.js';
import { api } from './api.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup() {
  let config = normalizeConfig({ title: 'First', dashboards: [{ id: 'home', groups: [] }] });
  const onSaved = vi.fn((saved) => { config = saved; });
  const onError = vi.fn();
  const save = vi.spyOn(api, 'saveConfig').mockImplementation(async (snapshot) => snapshot);
  const saves = createConfigSaves({ getConfig: () => config, onSaved, onError });
  saves.reset('initial');
  return {
    saves, save, onSaved, onError,
    edit(title) { config = { ...config, title }; saves.changed(); },
    config: () => config
  };
}

describe('configuration save lifecycle', () => {
  it('serializes concurrent flushes and ignores stale acknowledgements', async () => {
    const { saves, save, edit, config, onSaved } = setup();
    let acknowledge;
    save.mockImplementationOnce((snapshot) => new Promise((resolve) => { acknowledge = () => resolve({ ...snapshot, revision: 'new' }); }));
    edit('Older');
    const first = saves.flush();
    edit('Newest');
    const second = saves.flush();
    expect(save).toHaveBeenCalledTimes(1);
    acknowledge();
    await Promise.all([first, second]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.map(([snapshot]) => [snapshot.config.title, snapshot.revision])).toEqual([['Older', 'initial'], ['Newest', 'new']]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(config().title).toBe('Newest');
  });

  it('retries once with the same immutable snapshot while later edits stay pending', async () => {
    vi.useFakeTimers();
    const { saves, save, edit, config } = setup();
    save.mockRejectedValueOnce(new Error('Offline'));
    edit('Retry snapshot');
    const pending = saves.flush();
    edit('Later edit');
    await vi.advanceTimersByTimeAsync(300);
    await pending;
    expect(save.mock.calls.map(([snapshot]) => snapshot.config.title)).toEqual(['Retry snapshot', 'Retry snapshot', 'Later edit']);
    expect(config().title).toBe('Later edit');
  });

  it('retains failed revisions for an explicit retry', async () => {
    vi.useFakeTimers();
    const { saves, save, edit, onSaved } = setup();
    save.mockRejectedValue(new Error('Offline'));
    edit('Unsaved');
    const failure = saves.flush().catch((error) => error);
    await vi.advanceTimersByTimeAsync(300);
    expect((await failure).message).toBe('Offline');
    expect(onSaved).not.toHaveBeenCalled();
    save.mockImplementation(async (snapshot) => snapshot);
    await saves.flush();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unsaved' }));
    await saves.flush();
    expect(save).toHaveBeenCalledTimes(3);
  });

  it('debounces the latest revision and flush cancels the pending timer', async () => {
    vi.useFakeTimers();
    const { saves, save, edit } = setup();
    edit('First');
    saves.debounce();
    await vi.advanceTimersByTimeAsync(400);
    edit('Latest');
    saves.debounce();
    await vi.advanceTimersByTimeAsync(499);
    expect(save).not.toHaveBeenCalled();
    await saves.flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].config.title).toBe('Latest');
  });

  it('reports debounced failures without discarding edits', async () => {
    vi.useFakeTimers();
    const { saves, save, edit, onError, config } = setup();
    save.mockRejectedValue(new Error('Offline'));
    edit('Pending');
    saves.debounce();
    await vi.advanceTimersByTimeAsync(800);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Offline' }));
    expect(config().title).toBe('Pending');
    save.mockImplementation(async (snapshot) => snapshot);
    await saves.flush();
    expect(save).toHaveBeenCalledTimes(3);
  });

  it('resets loaded revisions and cleans up its debounce timer on destruction', async () => {
    vi.useFakeTimers();
    const { saves, save, edit } = setup();
    edit('Loaded');
    saves.reset();
    await saves.flush();
    expect(save).not.toHaveBeenCalled();
    edit('Unmounting');
    saves.debounce();
    saves.destroy();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
  });
});
