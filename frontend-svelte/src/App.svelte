<script>
  import { onDestroy, onMount, tick } from 'svelte';
  import './styles/startpage.css';
  import { preferences } from './lib/startpage-common.js';
  import { api } from './lib/api.js';
  import { applyThemeCssVars } from './lib/theme.js';
  import { createConfigSaves } from './lib/config-saves.js';
  import DashboardToolbar from './components/DashboardToolbar.svelte';
  import StartpageView from './components/StartpageView.svelte';

  // Root-owned server data and navigation. Components edit this configuration;
  // acknowledgements advance the saved revision without replacing live drafts.
  let config = { title: 'KISS Startpage', theme: {}, dashboards: [], themePresets: [] };
  let activeTabId = preferences.getTab();
  let activeTab = null;
  let currentLinkMode = preferences.getMode();
  let loading = true;
  let loadError = '';
  let editMode = false;
  let appVersion = '';
  let startpageView;
  let editor;
  let tools;
  let navigation = 0;
  let saving = false;
  let dirty = false;
  let saveError;
  let logoutFailed = false;
  let signingOut = false;
  let draftSync = 0;

  // Session UI is shared by the toolbar, login and account components.
  let authenticated = false;
  let authUser = '';
  let authMustChangePassword = false;
  let authSetupRequired = false;
  let accountPaneOpen = false;
  let messageText = '';
  let messageTone = 'is-success';
  let messageVisible = false;
  let messageTimer = null;

  const configSaves = createConfigSaves({
    getConfig: () => config,
    onSaving() { saving = true; saveError = null; },
    onSaved() { dirty = false; saving = false; saveError = null; },
    onError(error) {
      saving = false;
      saveError = error;
    }
  });

  function changeConfig({ save = true, debounce = false } = {}) {
    if (loading || loadError || !authenticated) return Promise.reject(new Error('Dashboard is unavailable.'));
    config = { ...config };
    dirty = true;
    configSaves.changed();
    if (!save) return;
    if (debounce) { configSaves.debounce(); return; }
    return configSaves.flush();
  }

  function retrySave() {
    configSaves.flush().catch(() => {}); // persistent error is displayed alongside the edit switch
  }

  function downloadDraft() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'kiss-dashboard-draft.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function warnIfDirty(event) {
    if (configSaves.pending()) {
      event.preventDefault();
      event.returnValue = true;
    }
  }

  function clearMessageTimer() {
    if (messageTimer) { clearTimeout(messageTimer); messageTimer = null; }
  }

  function hideMessage() {
    clearMessageTimer();
    messageVisible = false; messageText = ''; messageTone = 'is-success';
  }

  function showMessage(text, tone = 'is-success') {
    clearMessageTimer();
    messageText = text || ''; messageTone = tone || 'is-success';
    messageVisible = Boolean(messageText);
    if (messageVisible) messageTimer = setTimeout(hideMessage, 2000);
  }

  function setActiveTab(tabId) {
    hideMessage();
    activeTabId = config.dashboards.some(tab => tab.id === tabId) ? tabId : config.dashboards[0].id;
    preferences.setTab(activeTabId);
    accountPaneOpen = false;
    if (editMode) draftSync += 1;
  }

  function setLinkMode(mode) {
    currentLinkMode = mode === 'internal' ? 'internal' : 'external';
    preferences.setMode(currentLinkMode);
  }

  function applyPageTitle() {
    document.title = (config?.title || '').toString().trim() || 'KISS Startpage';
  }

  async function loadConfig() {
    loading = true;
    loadError = '';
    try {
      const loaded = await api.getConfig();
      config = loaded.config;
      configSaves.reset(loaded.revision);
      setActiveTab(activeTabId);
      applyPageTitle();
    } catch (error) {
      console.error(error);
      loadError = 'The startpage configuration could not be loaded.';
    } finally {
      loading = false;
    }
    if (!loadError) await followLocation();
  }

  async function enterEditMode(push = true) {
    if (loading || loadError || editMode) return;
    const request = ++navigation;
    if (push) history.pushState(null, '', '/edit');
    try {
      tools ??= await import('./lib/editor.js');
      if (request !== navigation) return;
      editMode = true;
      if (!appVersion) api.fetchVersion().then(version => { appVersion = version; });
      const status = await api.getAuthStatus();
      if (request !== navigation) return;
      if (!status?.authenticated) {
        authSetupRequired = Boolean(status?.setupRequired);
        authenticated = false;
        return;
      }
      authUser = status?.username || 'admin';
      authMustChangePassword = Boolean(status?.mustChangePassword);
      authenticated = true;
      draftSync += 1;
      if (authMustChangePassword) accountPaneOpen = true;
    } catch (error) {
      if (request !== navigation) return;
      if (!tools) {
        loadError = 'The editor could not be loaded. Reload the page to try again.';
        return;
      }
      showMessage('Admin API unavailable. Check backend service.', 'is-danger');
    }
  }

  async function exitEditMode(push = true) {
    const request = ++navigation;
    if (editMode) document.activeElement?.blur();
    try {
      await configSaves.flush();
    } catch (error) {
      if (!push && request === navigation) history.replaceState(null, '', '/edit');
      showMessage('Failed to save changes. Edit mode remains open.', 'is-danger');
      return false;
    }
    if (request !== navigation) return false;
    if (push) history.pushState(null, '', '/');
    editMode = false;
    authenticated = false;
    accountPaneOpen = false;
    logoutFailed = false;
    hideMessage();
    return true;
  }

  async function toggleEditMode() {
    if (signingOut) return;
    if (editMode) await exitEditMode();
    else await enterEditMode();
  }

  async function followLocation() {
    if (loading || loadError) return;
    if (/^\/edit\/?$/.test(location.pathname)) {
      if (editMode) navigation += 1;
      else await enterEditMode(false);
    } else if (await exitEditMode(false)) {
      await tick();
      startpageView?.focusSearch();
    }
  }

  async function logoutSubmit() {
    hideMessage();
    signingOut = true;
    try {
      await configSaves.flush();
    } catch (error) {
      signingOut = false;
      showMessage('Failed to save changes. Log out cancelled.', 'is-danger');
      return;
    }
    try { await api.logout(); } catch {
      logoutFailed = true;
      return;
    } finally { signingOut = false; }
    authUser = '';
    await exitEditMode();
  }

  function handleLoginSuccess(event) {
    authUser = event.detail.user;
    authMustChangePassword = Boolean(event.detail.mustChangePassword);
    authSetupRequired = false;
    authenticated = true;
    if (saveError?.status === 401) retrySave();
    else draftSync += 1;
    if (authMustChangePassword) accountPaneOpen = true;
  }

  function accountLinkLabel() {
    if (authMustChangePassword) return accountPaneOpen ? 'Close Setup' : 'Finish Setup';
    return accountPaneOpen ? 'Close Account' : 'Account';
  }

  onDestroy(() => {
    configSaves.destroy();
    clearMessageTimer();
  });

  onMount(() => {
    const pathname = window.location.pathname || '/';
    if (pathname === '/index.html' && window.history?.replaceState) window.history.replaceState(null, '', '/');
    else if (/^\/(?:edit\.html|admin(?:\.html)?)/.test(pathname) && window.history?.replaceState) window.history.replaceState(null, '', '/edit');
    loadConfig();
  });

  $: activeTab = config.dashboards.find((tab) => tab.id === activeTabId) || null;
  $: applyThemeCssVars(config.theme);
  $: { loading; activeTab; config; if (!loading && activeTab && !editMode) applyPageTitle(); }
</script>

<svelte:window on:popstate={followLocation} on:beforeunload={warnIfDirty} />

<svelte:head>
  <style data-kiss-route="native-hover">
    .entry-button { background-color: var(--entry-btn-base, transparent); }
    .entry-button:hover { background-color: var(--entry-btn-hover, var(--entry-btn-base, transparent)); }
    .entry-preview-button { background-color: var(--entry-btn-base, transparent); }
    .entry-preview-button:hover { background-color: var(--entry-btn-hover, var(--entry-btn-base, transparent)); }
  </style>
</svelte:head>

<section class="section">
  <div class={editMode ? 'admin-shell' : 'startpage-shell'} inert={signingOut}>
    {#if editMode}
      <div id="messageBox" class={`notification ${messageVisible ? '' : 'is-hidden'} ${messageTone}`.trim()}>{messageText}</div>
    {/if}

    {#if !loading && !loadError}
    <DashboardToolbar
      dashboards={config.dashboards}
      {activeTabId}
      {editMode}
      {authenticated}
      sortableTabs={tools?.sortableTabs}
      internalLinksEnabled={Boolean(activeTab?.enableInternalLinks)}
      {currentLinkMode}
      onSelectTab={setActiveTab}
      onAddTab={() => editor.openAddTabModal()}
      onToggleEdit={toggleEditMode}
      onLinkModeChange={setLinkMode}
      onConfigChange={changeConfig}
      {showMessage}
    >
      {#if editMode && authenticated}
        <span class="save-state" role="status">{saving ? 'Saving…' : dirty ? 'Not saved' : 'Saved'}</span>
      {/if}
    </DashboardToolbar>
    {/if}

    {#if saveError}
      <div class="notification is-warning" role="alert">
        {saveError.status === 401 ? 'Log in again to save your edits.' : saveError.message}
        {#if saveError.status === 409 || saveError.status === 428}
          <button type="button" class="button is-small" on:click={downloadDraft}>Download my draft</button>
          <button type="button" class="button is-small" on:click={() => location.reload()}>Reload server version</button>
        {:else if saveError.status !== 401}
          <button type="button" class="button is-small" on:click={retrySave}>Retry save</button>
        {/if}
      </div>
    {/if}
    {#if logoutFailed}
      <div class="notification is-danger" role="alert">Log out failed. Your session may still be active.
        <button type="button" class="button is-small" on:click={logoutSubmit}>Retry log out</button>
      </div>
    {/if}

    <StartpageView
      bind:this={startpageView}
      {editMode}
      dashboard={activeTab}
      dashboards={config.dashboards}
      theme={config.theme}
      {currentLinkMode}
      {loading}
      {loadError}
      onRetry={loadConfig}
    />

    {#if editMode && authenticated}
      <div class="admin-topbar-shell mt-3 mb-5">
        <div class="admin-topbar">
          <div class="admin-topbar-left">
            <h1 class="title is-4 mb-0">KISS Startpage</h1>
            <button id="accountLinkBtn" class={`button is-small account-link-btn ${authMustChangePassword ? 'is-warning' : 'is-link'} is-light`.trim()} type="button" on:click={() => (accountPaneOpen = !accountPaneOpen)}>{accountLinkLabel()}</button>
          </div>
          <div class="admin-topbar-actions">
            <button id="logoutBtn" class="button is-danger is-light is-small" type="button" on:click={logoutSubmit}>Log Out</button>
          </div>
        </div>
      </div>
    {/if}

    {#if editMode && (!authenticated || saveError?.status === 401)}
      <svelte:component this={tools.LoginView} bind:authSetupRequired {showMessage} on:loginsuccess={handleLoginSuccess} />
    {/if}

    {#if tools}
    <svelte:component this={tools.DashboardEditor}
      bind:this={editor}
      {config}
      {activeTabId}
      {editMode}
      {authenticated}
      {draftSync}
      onConfigChange={changeConfig}
      onActiveTabChange={setActiveTab}
      {showMessage}
    >
      <svelte:component this={tools.AccountPane}
        slot="account"
        open={accountPaneOpen}
        {authUser}
        {authMustChangePassword}
        on:close={() => (accountPaneOpen = false)}
        on:usernamechanged={(e) => { authUser = e.detail.user; }}
        on:passwordchanged={(e) => { authMustChangePassword = Boolean(e.detail.mustChangePassword); if (!authMustChangePassword) accountPaneOpen = false; }}
      />
    </svelte:component>
    {/if}

    {#if appVersion && editMode}
      <div class="app-version-badge">v{appVersion}</div>
    {/if}
  </div>
</section>
