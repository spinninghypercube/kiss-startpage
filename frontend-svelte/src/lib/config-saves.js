import { api } from './api.js';

// Owns save scheduling, not configuration: every snapshot reads the root's latest data.
export function createConfigSaves({ getConfig, onSaved, onError, onSaving }) {
  let revision = 0;
  let serverRevision;
  let savedRevision = 0;
  let timer = null;
  let inFlight = null;

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  async function saveSnapshot(snapshot) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await api.saveConfig(snapshot);
      } catch (error) {
        if (error.status && error.status < 500) throw error;
        lastError = error;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    throw lastError || new Error('Failed to save configuration.');
  }

  async function saveNextRevision() {
    const snapshotRevision = revision;
    if (!serverRevision) throw new Error('Load the dashboard before saving.');
    onSaving?.();
    const snapshot = { config: structuredClone(getConfig()), revision: serverRevision };
    const saved = await saveSnapshot(snapshot);
    serverRevision = saved.revision;
    savedRevision = Math.max(savedRevision, snapshotRevision);
    // A delayed acknowledgement must never replace edits made since its snapshot.
    if (snapshotRevision === revision) onSaved(saved.config);
  }

  async function flush() {
    clearTimer();
    while (savedRevision < revision) {
      if (!inFlight) {
        inFlight = saveNextRevision().catch((error) => {
          clearTimer();
          onError(error);
          throw error;
        }).finally(() => { inFlight = null; });
      }
      await inFlight;
    }
  }

  return {
    changed() { revision += 1; },
    reset(version) { clearTimer(); revision = 0; savedRevision = 0; serverRevision = version; },
    pending() { return savedRevision < revision; },
    debounce() {
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        flush().catch(() => {}); // reported once by the shared in-flight request
      }, 500);
    },
    flush,
    destroy: clearTimer
  };
}
