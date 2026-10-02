import { StartpageCommon } from './startpage-common.js';

// Owns save scheduling, not configuration: every snapshot reads the root's latest data.
export function createConfigSaves({ getConfig, onSaved, onError }) {
  let revision = 0;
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
        return await StartpageCommon.saveConfig(snapshot);
      } catch (error) {
        lastError = error;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
    throw lastError || new Error('Failed to save configuration.');
  }

  async function saveNextRevision() {
    const snapshotRevision = revision;
    const snapshot = StartpageCommon.normalizeConfig(getConfig());
    const saved = await saveSnapshot(snapshot);
    savedRevision = Math.max(savedRevision, snapshotRevision);
    // A delayed acknowledgement must never replace edits made since its snapshot.
    if (snapshotRevision === revision) onSaved(saved);
  }

  async function flush() {
    clearTimer();
    while (savedRevision < revision) {
      if (!inFlight) {
        inFlight = saveNextRevision().finally(() => { inFlight = null; });
      }
      await inFlight;
    }
  }

  return {
    changed() { revision += 1; },
    reset() { revision = 0; savedRevision = 0; },
    debounce() {
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        flush().catch(onError);
      }, 500);
    },
    flush,
    destroy: clearTimer
  };
}
