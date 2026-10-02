<script>
  import ThemeEditor from './ThemeEditor.svelte';
  import { nextThemePresetName } from '../lib/theme.js';

  export let config;
  export let dashboard = null;
  export let draftSync = 0;
  export let showThemeEditor = false;
  export let themePresetName = '';
  export let onConfigChange;
  export let onDeleteTab;
  export let showMessage;

  let pageTitleDraft = '';
  let enableInternalLinksDraft = false;
  let openLinksInNewTabDraft = true;

  export function syncDrafts() {
    if (!dashboard) return;
    pageTitleDraft = dashboard.label || '';
    enableInternalLinksDraft = Boolean(dashboard.enableInternalLinks);
    openLinksInNewTabDraft = dashboard.openLinksInNewTab !== false;
    if (!themePresetName.trim()) themePresetName = nextThemePresetName(config.themePresets);
  }

  async function saveTabTitle() {
    showMessage('');
    if (!dashboard) { showMessage('Tab not found.', 'is-danger'); return; }
    const tabTitle = pageTitleDraft.trim();
    if (!tabTitle) { showMessage('Tab title cannot be empty.', 'is-danger'); pageTitleDraft = dashboard.label; return; }
    if (dashboard.label === tabTitle) return;
    dashboard.label = tabTitle;
    await onConfigChange();
  }

  async function saveTabSettings() {
    showMessage('');
    if (!dashboard) { showMessage('Tab not found.', 'is-danger'); return; }
    dashboard.enableInternalLinks = Boolean(enableInternalLinksDraft);
    dashboard.openLinksInNewTab = Boolean(openLinksInNewTabDraft);
    await onConfigChange();
  }

  function updateTheme(theme, { commit = false } = {}) {
    config.theme = theme;
    return onConfigChange({ save: commit, debounce: commit });
  }

  async function savePresets(presets) {
    config.themePresets = presets;
    await onConfigChange();
  }

  // Sync only on entry, explicit tab selection or a current server acknowledgement;
  // unrelated reactive updates must not reset a title still being typed.
  $: { draftSync; syncDrafts(); }
</script>

<div class="box panel-box startpage-settings-box">
  <div class="settings-head">
    <h2 class="title is-5">Tab Settings</h2>
    <div class="settings-actions">
      <button id="liveColorEditorToggleBtn" class="button is-link is-light is-small" type="button" on:click={() => (showThemeEditor = !showThemeEditor)}>{showThemeEditor ? 'Hide theme editor' : 'Show theme editor'}</button>
      <button id="deleteDashboardBtn" class="button is-danger is-light is-small delete-startpage-btn" type="button" disabled={config.dashboards.length <= 1} on:click={onDeleteTab}>Delete tab</button>
    </div>
  </div>
  <div class="field mb-3">
    <label class="label" for="pageTitleInput">Tab Title</label>
    <div class="title-editor">
      <input id="pageTitleInput" class="input" type="text" maxlength="80" placeholder="Startpage 1" bind:value={pageTitleDraft} on:keydown={(e)=> e.key === 'Enter' && e.currentTarget.blur()} on:blur={() => saveTabTitle().catch((err) => { console.error(err); showMessage('Failed to update tab title.', 'is-danger'); })} />
    </div>
  </div>
  <div class="field mb-3">
    <div class="mode-switch mode-switch-plain">
      <label class="ios-switch" for="enableInternalLinksCheckbox">
        <input id="enableInternalLinksCheckbox" type="checkbox" bind:checked={enableInternalLinksDraft} on:change={() => saveTabSettings().catch((err) => { console.error(err); showMessage('Failed to update tab settings.', 'is-danger'); })} aria-label="Use internal and external links" />
        <span class="ios-switch-slider"></span>
      </label>
      <span class="mode-switch-label">Use internal and external links</span>
    </div>
  </div>
  <div class="field mb-3">
    <div class="mode-switch mode-switch-plain">
      <label class="ios-switch" for="openLinksInNewTabCheckbox">
        <input id="openLinksInNewTabCheckbox" type="checkbox" bind:checked={openLinksInNewTabDraft} on:change={() => saveTabSettings().catch((err) => { console.error(err); showMessage('Failed to update tab settings.', 'is-danger'); })} aria-label="Open links in a new tab" />
        <span class="ios-switch-slider"></span>
      </label>
      <span class="mode-switch-label">Open links in a new tab</span>
    </div>
  </div>

  <div id="liveColorEditorPanel" class={`live-color-editor-panel ${showThemeEditor ? '' : 'is-hidden'}`.trim()}>
    <div class="live-color-editor-head">
      <h3 class="title is-5">Theme Editor</h3>
    </div>
    <ThemeEditor
      theme={config.theme}
      savedPresets={config.themePresets}
      presetName={themePresetName}
      onPresetNameChange={(name) => (themePresetName = name || themePresetName)}
      {updateTheme}
      {savePresets}
      {showMessage}
    />
  </div>
</div>
