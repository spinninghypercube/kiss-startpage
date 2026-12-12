<script>
  import { createEventDispatcher, onDestroy } from 'svelte';
  import { api, MAX_ICON_BYTES } from '../lib/api.js';
  import { readFileAsDataUrl, resolveLink } from '../lib/startpage-common.js';
  import { dialog } from '../lib/dialog.js';

  export let open = false;
  export let isNew = false;
  export let groupId = '';
  export let buttonId = '';
  export let initialData = { name: '', icon: '', externalUrl: '', internalUrl: '', iconData: '', iconMeta: null };
  export let internalLinksEnabled = false;
  export let entryBudget = 0;
  let notice = '';
  function showMessage(text) { notice = text; }

  const dispatch = createEventDispatcher();
  const initialSearchPrompt = 'Enter at least 2 characters, or enter a URL for its website icon.';

  let name = '';
  let icon = '';
  let externalUrl = '';
  let internalUrl = '';
  let iconData = '';
  let iconMeta = null;
  let clearIconData = false;
  let uploadEl;

  let searchQuery = '';
  let searchGroups = [];
  let searchStatus = initialSearchPrompt;
  let searchStatusTone = 'muted';
  let searchRequest;
  let session;
  let readingFile = false;
  let pickerUsed = false;
  let advanced = false;
  let searchTimer = null;
  let selectedIconKey = '';
  let importingIconKey = '';
  let iconProviders = [];
  let iconifyCollections = [];
  let enabledProviders = [];
  let preferenceSaving = false;
  let iconCatalogueStatus = 'loading';

  function cancelRequests() {
    session?.abort();
    clearSearchTimer();
  }
  onDestroy(cancelRequests);
  $: if (open) initDraft(); else cancelRequests();

  $: previewSrc = clearIconData ? '' : (iconData || (icon.trim() ? 'icons/' + icon.trim() : ''));
  $: busy = Boolean(importingIconKey || readingFile);
  $: draft = {
    id: buttonId, name: name.trim(), icon: icon.trim(),
    links: { external: externalUrl.trim(), internal: internalUrl.trim() },
    iconMeta: clearIconData ? null : iconMeta, iconData: clearIconData ? '' : iconData
  };
  // Embedded data is base64 ASCII. Exclude it from per-keystroke serialization.
  $: remaining = entryBudget - new Blob([JSON.stringify({ ...draft, iconData: '' })]).size - draft.iconData.length;

  function initDraft() {
    cancelRequests();
    session = new AbortController();
    pickerUsed = advanced = readingFile = false;
    notice = '';
    name = initialData.name || '';
    icon = initialData.icon || '';
    externalUrl = initialData.externalUrl || '';
    internalUrl = initialData.internalUrl || '';
    iconData = initialData.iconData || '';
    iconMeta = initialData.iconMeta && typeof initialData.iconMeta === 'object' ? { ...initialData.iconMeta } : null;
    clearIconData = false;
    iconProviders = [];
    iconifyCollections = [];
    enabledProviders = [];
    preferenceSaving = false;
    iconCatalogueStatus = 'loading';
    searchQuery = '';
    searchGroups = [];
    searchStatusTone = 'muted';
    searchStatus = initialSearchPrompt;
    selectedIconKey = iconMeta?.provider && iconMeta?.reference ? iconResultKey(iconMeta) : '';
    importingIconKey = '';
    if (uploadEl) uploadEl.value = '';
    loadIconSources();
  }

  async function loadIconSources() {
    const { signal } = session;
    try {
      const [catalogue, preferences] = await Promise.all([
        api.listIconSources(signal),
        api.getIconPreferences(signal)
      ]);
      if (signal.aborted) return;
      const providers = Array.isArray(preferences?.providers)
        ? preferences.providers.filter((item) => item && item.id && item.label)
        : (Array.isArray(catalogue?.providers) ? catalogue.providers : []);
      if (providers.length) {
        iconProviders = providers;
        iconifyCollections = Array.isArray(catalogue?.items)
          ? catalogue.items.filter((item) => item?.provider === 'iconify')
          : [];
        enabledProviders = Array.isArray(preferences?.enabledProviders)
          ? preferences.enabledProviders.filter((id) => providers.some((provider) => provider.id === id))
          : providers.map((provider) => provider.id);
        iconCatalogueStatus = 'ready';
        if (pickerUsed) scheduleSearch(0);
        return;
      }
      throw new Error('The icon catalogue is empty.');
    } catch (error) {
      if (signal.aborted) return;
      console.warn('Icon source catalogue unavailable.', error);
      iconProviders = [];
      iconifyCollections = [];
      enabledProviders = [];
      iconCatalogueStatus = 'error';
      searchStatusTone = 'has-text-danger';
      searchStatus = 'The icon catalogue could not be loaded. Try again.';
    }
  }

  function clearSearchTimer() {
    searchRequest?.abort();
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
  }

  function scheduleSearch(delayMs = 220) {
    clearSearchTimer();
    if (!pickerUsed) return;
    searchGroups = [];
    searchTimer = setTimeout(() => {
      searchTimer = null;
      searchRequest = new AbortController();
      runSearch(searchRequest.signal);
    }, delayMs);
  }

  async function runSearch(signal) {
    const query = (searchQuery || '').trim();

    if (query.length < 2 && !externalUrl.trim() && !internalUrl.trim()) {
      searchGroups = [];
      searchStatusTone = 'muted';
      searchStatus = initialSearchPrompt;
      return;
    }

    if (!enabledProviders.length) {
      searchGroups = [];
      searchStatusTone = 'has-text-warning';
      searchStatus = 'Enable at least one icon source.';
      return;
    }

    if (iconCatalogueStatus !== 'ready') {
      searchGroups = [];
      searchStatusTone = 'has-text-danger';
      searchStatus = 'The icon catalogue is not ready.';
      return;
    }

    searchStatusTone = 'muted';
    searchStatus = query.length >= 2
      ? `Searching "${query}" across ${enabledProviders.length} enabled source${enabledProviders.length === 1 ? '' : 's'}...`
      : 'Discovering website icons...';
    try {
      const external = resolveLink(externalUrl);
      const internal = resolveLink(internalUrl, 'internal');
      const payload = await api.searchIcons(query, 18, {
        externalUrl: /^https?:\/\//i.test(external) ? external : '',
        internalUrl: internalLinksEnabled && /^https?:\/\//i.test(internal) ? internal : '',
        signal
      });
      if (signal.aborted) return;
      const groups = Array.isArray(payload?.groups) ? payload.groups : [];
      searchGroups = groups.filter((group) =>
        group?.status === 'error' || (Array.isArray(group?.items) && group.items.length > 0)
      );
      const itemCount = groups.reduce((total, group) => total + (Array.isArray(group?.items) ? group.items.length : 0), 0);
      const resultGroupCount = groups.filter((group) => Array.isArray(group?.items) && group.items.length > 0).length;
      const errorCount = groups.filter((group) => group?.status === 'error').length;
      searchStatusTone = itemCount ? 'muted' : (errorCount ? 'has-text-danger' : 'has-text-warning');
      searchStatus = itemCount
        ? `Found ${itemCount} icon${itemCount === 1 ? '' : 's'} across ${resultGroupCount} source${resultGroupCount === 1 ? '' : 's'}${errorCount ? `; ${errorCount} source${errorCount === 1 ? '' : 's'} unavailable` : ''}.`
        : (errorCount ? 'No icons found; one or more icon sources are unavailable.' : 'No icons found.');
    } catch (error) {
      if (signal.aborted) return;
      searchGroups = [];
      searchStatusTone = 'has-text-danger';
      searchStatus = 'Icon search unavailable.';
    }
  }

  async function importIcon(item) {
    const { signal } = session;
    notice = '';
    const reference = String(item?.reference || '').trim();
    const provider = String(item?.provider || '').trim();
    const nextIconKey = iconResultKey(item);
    importingIconKey = nextIconKey;
    searchStatusTone = 'muted';
    searchStatus = `Importing "${reference}" from ${providerLabel(provider)}...`;
    try {
      const payload = await api.importIcon(provider, reference, signal);
      if (signal.aborted) return;

      iconData = payload?.iconData || '';
      if (payload?.icon) {
        icon = payload.icon;
      } else if (reference) {
        icon = `${reference}.svg`;
      }
      iconMeta = {
        provider,
        reference: payload?.reference || reference,
        license: payload?.license || item?.license || '',
        licenseUrl: payload?.licenseUrl || item?.licenseUrl || '',
        sourceUrl: payload?.sourceUrl || item?.sourceUrl || ''
      };
      selectedIconKey = iconResultKey(iconMeta);
      clearIconData = false;
      if (uploadEl) uploadEl.value = '';
      searchStatusTone = 'has-text-success';
      searchStatus = `Selected ${payload?.name || reference}. Click Save to store it in this button.`;
    } catch (error) {
      if (signal.aborted) return;
      searchStatusTone = 'has-text-danger';
      searchStatus = error.message || 'Failed to import icon.';
    } finally {
      if (!signal.aborted) importingIconKey = '';
    }
  }

  function iconResultKey(item) {
    return `${String(item?.provider || '').trim()}::${String(item?.reference || '').trim()}`;
  }

  async function handleUploadChange(event) {
    const file = event.currentTarget?.files?.[0] || null;
    if (!file) return;
    notice = '';
    if (file.size === 0 || file.size > MAX_ICON_BYTES || !/^image\/(?:png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(file.type)) {
      uploadEl.value = '';
      notice = 'Choose a supported image up to 2 MiB.';
      return;
    }
    const { signal } = session;
    readingFile = true;
    try {
      const dataUrl = await readFileAsDataUrl(file, signal);
      const preview = new Image();
      preview.src = dataUrl;
      await preview.decode();
      if (signal.aborted) return;
      icon = file.name;
      iconData = dataUrl;
      iconMeta = null;
      selectedIconKey = '';
      clearIconData = false;
    } catch {
      if (!signal.aborted) notice = 'Failed to preview uploaded icon.';
    } finally {
      if (!signal.aborted) readingFile = false;
    }
  }

  function providerLabel(providerId) {
    return iconProviders.find((item) => item.id === providerId)?.label || providerId || 'Icon source';
  }

  async function toggleProvider(providerId, checked) {
    const { signal } = session;
    clearSearchTimer();
    const previous = [...enabledProviders];
    enabledProviders = checked
      ? iconProviders.map((provider) => provider.id).filter((id) => id === providerId || previous.includes(id))
      : previous.filter((id) => id !== providerId);
    preferenceSaving = true;
    try {
      const payload = await api.saveIconPreferences(enabledProviders);
      if (signal.aborted) return;
      enabledProviders = Array.isArray(payload?.enabledProviders) ? payload.enabledProviders : enabledProviders;
      scheduleSearch(80);
    } catch (error) {
      if (signal.aborted) return;
      enabledProviders = previous;
      showMessage(error.message || 'Failed to save icon source preferences.', 'is-danger');
    } finally {
      if (!signal.aborted) preferenceSaving = false;
    }
  }

  function handleClose() {
    cancelRequests();
    dispatch('close');
  }

  function handleSave() {
    if (busy || remaining < 0) return;
    const hasAnyInput = Boolean(
      name.trim() || icon.trim() || externalUrl.trim() || internalUrl.trim() || clearIconData || iconData
    );
    if (isNew && !hasAnyInput) {
      dispatch('close');
      return;
    }
    if (!name.trim()) {
      showMessage('Button name is required.', 'is-danger');
      return;
    }
    if ((!externalUrl.trim() && (!internalLinksEnabled || !internalUrl.trim())) ||
      (externalUrl.trim() && !resolveLink(externalUrl)) || (internalLinksEnabled && internalUrl.trim() && !resolveLink(internalUrl, 'internal'))) {
      showMessage('Enter a valid URL for this tab.');
      return;
    }
    dispatch('save', draft);
  }

  function handleDelete() {
    dispatch('deleterequest', { groupId, buttonId, buttonName: name });
  }
</script>

<dialog id="entryModal" class="modal" class:is-active={open} aria-labelledby="entryModalTitle"
  use:dialog={{ open, focus: '#entryNameInput' }} on:cancel|preventDefault={handleClose}>
  <button type="button" tabindex="-1" class="modal-background" aria-label="Close dialog" on:click={handleClose}></button>
  <div class="modal-card">
    <header class="modal-card-head">
      <div class="entry-modal-head">
        <p id="entryModalTitle" class="modal-card-title">{isNew ? 'Add Button' : `Edit Button: ${name || ''}`}</p>
        <div class="entry-modal-head-actions">
          <button id="entryCloseBtn" class="button icon-action" type="button" title="Close" aria-label="Close" on:click={handleClose}>✕</button>
        </div>
      </div>
    </header>
    {#if notice}<div role="alert" class="notification is-warning mb-0">{notice}</div>{/if}
    <section class="modal-card-body">
      <div class="columns is-multiline">
        <div class="column is-12">
          <label class="label" for="entryNameInput">Button Name</label>
          <input id="entryNameInput" class="input" type="text" maxlength="80" required bind:value={name} />
        </div>

        <div id="entryExternalUrlColumn" class={`column ${internalLinksEnabled ? 'is-6' : 'is-12'}`}>
          <label class="label" for="entryExternalUrlInput">External URL</label>
          <div class="field url-input-row">
            <p class="control is-expanded"><input id="entryExternalUrlInput" class="input" type="url" placeholder="https://example.com" bind:value={externalUrl} on:input={() => scheduleSearch(450)} /></p>
          </div>
        </div>

        <div id="entryInternalUrlColumn" class={`column is-6 ${internalLinksEnabled ? '' : 'is-hidden'}`.trim()}>
          <label class="label" for="entryInternalUrlInput">Internal URL</label>
          <div class="field url-input-row">
            <p class="control is-expanded"><input id="entryInternalUrlInput" class="input" type="url" placeholder="http://192.168.x.x:port" bind:value={internalUrl} on:input={() => scheduleSearch(450)} disabled={!internalLinksEnabled} /></p>
          </div>
        </div>

        <div id="entryUrlHelpColumn" class="column is-12">
          <p id="entryUrlHelpText" class="help">
            {internalLinksEnabled ? 'At least one URL (external or internal) is required.' : 'External URL is required (internal links are disabled for this tab).'}
          </p>
          {#if resolveLink(externalUrl) !== externalUrl.trim()}<p class="help">{resolveLink(externalUrl)}</p>{/if}
          {#if internalLinksEnabled && resolveLink(internalUrl, 'internal') !== internalUrl.trim()}<p class="help">{resolveLink(internalUrl, 'internal')}</p>{/if}
        </div>

        <div class="column is-12">
          <label id="entryIconPreview" class="label" for="entryIconSearchInput">
            {#if previewSrc}
              <img class="icon-preview" src={previewSrc} alt="" /> Change icon
            {:else}
              Find an icon
            {/if}
          </label>
          <input id="entryIconSearchInput" class="input" type="search" maxlength="80" placeholder="Search icons or discover website icon"
            bind:value={searchQuery} on:focus={() => { if (!pickerUsed) { pickerUsed = true; scheduleSearch(0); } }}
            on:input={() => { pickerUsed = true; scheduleSearch(); }} disabled={iconCatalogueStatus !== 'ready'} />
          <p id="entryIconSearchStatus" role="status" class={`help mt-2 ${searchStatusTone}`.trim()}>{searchStatus}</p>
        </div>
        <div class="column is-12">
          <label for="entryIconUpload">Upload icon (up to 2 MiB)</label>
          <input id="entryIconUpload" class="input" type="file" accept=".svg,.png,.jpg,.jpeg,.gif,.webp,.ico" bind:this={uploadEl} disabled={busy} on:change={handleUploadChange} />
          {#if iconData}
            <label class="checkbox mt-2">
              <input id="entryClearIconData" type="checkbox" bind:checked={clearIconData} on:change={() => { if (clearIconData) selectedIconKey = ''; }} />
              Clear embedded icon
            </label>
          {/if}
          <p class="help" role="status">{remaining < 0 ? 'Dashboard exceeds 10 MiB. Choose a smaller icon.' : `${(remaining / 1048576).toFixed(2)} MiB remaining in dashboard`}</p>
        </div>

        <div class="column is-12">
          {#if iconCatalogueStatus === 'error'}
            <div class="icon-catalogue-error">
              <p class="help has-text-danger">The icon catalogue could not be loaded.</p>
              <button class="button is-small" type="button" on:click={loadIconSources}>Try again</button>
            </div>
          {:else}
            <details bind:open={advanced}>
              <summary>Icon sources and filename</summary>
              {#if !isNew}
                <label class="label mt-2" for="entryIconInput">Icon filename</label>
                <input id="entryIconInput" class="input mb-3" type="text" maxlength="120" placeholder="example.svg" bind:value={icon} />
              {/if}
            <div class="icon-provider-options" aria-label="Icon sources">
              {#each iconProviders as provider (provider.id)}
                <label class="icon-provider-option" title={provider.description || provider.label}>
                  <input
                    type="checkbox"
                    checked={enabledProviders.includes(provider.id)}
                    disabled={iconCatalogueStatus !== 'ready' || preferenceSaving}
                    on:change={(event) => toggleProvider(provider.id, event.currentTarget.checked)}
                  />
                  <span>
                    <span class="icon-provider-option-label">{provider.label}</span>
                    {#if provider.id === 'iconify'}
                      <span class="icon-provider-option-detail">{iconifyCollections.length} collections</span>
                    {/if}
                  </span>
                </label>
              {/each}
            </div>
            <p class="help icon-provider-save-status">{preferenceSaving ? 'Saving source selection…' : 'Source selection is stored for your account on this server.'}</p>
            </details>
          {/if}
          <div id="entryIconSearchResults" class="icon-search-groups">
            {#each searchGroups as group (group.provider)}
              <section class="icon-search-group">
                <div class="icon-search-group-head">
                  <h4>{group.label}</h4>
                  {#if group.status === 'error'}
                    <span class="icon-provider-status is-error">{group.message || 'Source unavailable.'}</span>
                  {/if}
                </div>
                {#if Array.isArray(group.items) && group.items.length}
                  <div class="icon-search-results">
                    {#each group.items as item (iconResultKey(item))}
                      <button
                        type="button"
                        class="icon-search-result"
                        class:is-selected={selectedIconKey === iconResultKey(item)}
                        class:is-importing={importingIconKey === iconResultKey(item)}
                        title={selectedIconKey === iconResultKey(item) ? `${item.name} selected` : `Use ${item.name}`}
                        aria-label={`Use icon ${item.name}`}
                        aria-pressed={selectedIconKey === iconResultKey(item)}
                        disabled={busy}
                        on:click={() => importIcon(item)}
                      >
                        <span class="icon-search-result-media">
                          {#if item.previewUrl}
                            <img src={item.previewUrl} alt="" loading="lazy" />
                          {:else}
                            ◻
                          {/if}
                        </span>
                        <span class="icon-search-result-meta">
                          <span class="icon-search-result-name">{item.name || item.reference || 'Icon'}</span>
                          <span class="icon-search-result-sub">{[item.reference, item.category, item.license].filter(Boolean).join(' · ')}</span>
                        </span>
                        {#if selectedIconKey === iconResultKey(item)}
                          <span class="icon-search-result-selection" aria-hidden="true">✓ Selected</span>
                        {:else if importingIconKey === iconResultKey(item)}
                          <span class="icon-search-result-selection" aria-hidden="true">Selecting…</span>
                        {/if}
                      </button>
                    {/each}
                  </div>
                {/if}
              </section>
            {/each}
          </div>
        </div>
      </div>
    </section>

    <footer class="modal-card-foot entry-modal-footer">
      <div class="entry-modal-footer-top">
        {#if !isNew}<button id="entryDeleteBtn" class="button is-danger is-light is-small entry-modal-delete-btn" type="button" on:click={handleDelete}>Delete</button>{/if}
        <button id="entryCancelBtn" class="button" type="button" on:click={handleClose}>Cancel</button>
      </div>
      <div class="entry-modal-footer-bottom">
        <button id="entrySaveBtn" class="button is-link" type="button" disabled={busy || remaining < 0} on:click={handleSave}>{busy ? 'Loading icon…' : isNew ? 'Add Button' : 'Save'}</button>
      </div>
    </footer>
  </div>
</dialog>
