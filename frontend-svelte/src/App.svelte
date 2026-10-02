<script>
  import { onDestroy, onMount, tick } from 'svelte';
  import './styles/startpage.css';
  import './styles/edit.css';
  import { StartpageCommon } from './lib/startpage-common.js';
  import { applyThemeCssVars } from './lib/theme.js';
  import { createConfigSaves } from './lib/config-saves.js';
  import LoginView from './components/LoginView.svelte';
  import AccountPane from './components/AccountPane.svelte';
  import DashboardToolbar from './components/DashboardToolbar.svelte';
  import StartpageView from './components/StartpageView.svelte';
  import DashboardEditor from './components/DashboardEditor.svelte';

  // Root-owned server data and navigation. Components edit this configuration;
  // only the root replaces it or accepts a current save acknowledgement.
  let config = { title: 'KISS Startpage', theme: {}, dashboards: [], themePresets: [] };
  let activeTabId = StartpageCommon.getActiveStartpageId();
  let activeTab = null;
  let currentLinkMode = StartpageCommon.getLinkMode();
  let loading = true;
  let loadError = '';
  let editMode = false;
  let appVersion = '';
  let startpageView;
  let editor;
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
    onSaved(saved) {
      config = StartpageCommon.normalizeConfig(saved);
      ensureActiveTab();
      draftSync += 1;
    },
    onError(error) {
      console.error(error);
      showMessage('Failed to save changes. Your edits are still open.', 'is-danger');
    }
  });

  function changeConfig({ save = true, debounce = false } = {}) {
    config = StartpageCommon.clone(config);
    configSaves.changed();
    if (!save) return;
    if (debounce) { configSaves.debounce(); return; }
    return configSaves.flush();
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

  function ensureActiveTab() {
    if (!Array.isArray(config.dashboards) || !config.dashboards.length) {
      config.dashboards = [{
        id: StartpageCommon.createId('tab'), label: 'Startpage 1',
        enableInternalLinks: false, openLinksInNewTab: true,
        showLinkModeToggle: true, themePresets: [], groups: []
      }];
    }
    if (!activeTabId || !config.dashboards.some((tab) => tab.id === activeTabId)) {
      activeTabId = config.dashboards[0].id;
    }
  }

  function getValidStartpageId(requestedId) {
    const dashboards = Array.isArray(config?.dashboards) ? config.dashboards : [];
    if (!dashboards.length) return '';
    if (requestedId && dashboards.some((tab) => tab.id === requestedId)) return requestedId;
    const saved = StartpageCommon.getActiveStartpageId();
    if (saved && dashboards.some((tab) => tab.id === saved)) return saved;
    return dashboards[0].id;
  }

  function setActiveTab(tabId) {
    hideMessage();
    activeTabId = getValidStartpageId(tabId);
    ensureActiveTab();
    StartpageCommon.setActiveStartpageId(activeTabId);
    accountPaneOpen = false;
    if (editMode) draftSync += 1;
  }

  function setLinkMode(mode) {
    currentLinkMode = mode === 'internal' ? 'internal' : 'external';
    StartpageCommon.setLinkMode(currentLinkMode);
  }

  function applyPageTitle() {
    document.title = (config?.title || '').toString().trim() || 'KISS Startpage';
  }

  async function loadConfig() {
    loading = true;
    loadError = '';
    try {
      config = StartpageCommon.normalizeConfig(await StartpageCommon.getConfig());
      configSaves.reset();
      activeTabId = getValidStartpageId('');
      ensureActiveTab();
      StartpageCommon.setActiveStartpageId(activeTabId);
      applyPageTitle();
    } catch (error) {
      console.error(error);
      loadError = 'The startpage configuration could not be loaded.';
    } finally {
      loading = false;
    }
  }

  async function enterEditMode() {
    if (window.history?.pushState) window.history.pushState(null, '', '/edit');
    editMode = true;
    try {
      const status = await StartpageCommon.getAuthStatus();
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
      console.error(error);
      showMessage('Admin API unavailable. Check backend service.', 'is-danger');
    }
  }

  async function exitEditMode() {
    try {
      await configSaves.flush();
    } catch (error) {
      console.error(error);
      showMessage('Failed to save changes. Edit mode remains open.', 'is-danger');
      return false;
    }
    if (window.history?.pushState) window.history.pushState(null, '', '/');
    editMode = false;
    authenticated = false;
    accountPaneOpen = false;
    hideMessage();
    return true;
  }

  async function toggleEditMode() {
    if (editMode) await exitEditMode();
    else await enterEditMode();
  }

  async function logoutSubmit() {
    hideMessage();
    try {
      await configSaves.flush();
    } catch (error) {
      console.error(error);
      showMessage('Failed to save changes. Log out cancelled.', 'is-danger');
      return;
    }
    try { await StartpageCommon.logout(); } catch (error) { console.warn(error); }
    authUser = '';
    await exitEditMode();
  }

  function handleLoginSuccess(event) {
    authUser = event.detail.user;
    authMustChangePassword = Boolean(event.detail.mustChangePassword);
    authSetupRequired = false;
    authenticated = true;
    draftSync += 1;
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
    const startInEditMode = /^\/edit\/?$/.test(window.location.pathname);
    loadConfig().then(async () => {
      if (startInEditMode) { enterEditMode(); return; }
      await tick();
      startpageView?.focusSearch();
    });
    StartpageCommon.fetchVersion().then(version => { appVersion = version; });
  });

  $: { config; activeTabId; ensureActiveTab(); activeTab = config.dashboards.find((tab) => tab.id === activeTabId) || null; }
  $: applyThemeCssVars(config.theme);
  $: { loading; activeTab; config; if (!loading && activeTab && !editMode) applyPageTitle(); }
</script>

<svelte:head>
  <style data-kiss-route="native-hover">
    .entry-button { background-color: var(--entry-btn-base, transparent); }
    .entry-button:hover { background-color: var(--entry-btn-hover, var(--entry-btn-base, transparent)); }
    .entry-preview-button { background-color: var(--entry-btn-base, transparent); }
    .entry-preview-button:hover { background-color: var(--entry-btn-hover, var(--entry-btn-base, transparent)); }
  </style>
</svelte:head>

<section class="section">
  <div class={editMode ? 'admin-shell' : 'startpage-shell'}>
    {#if editMode}
      <div id="messageBox" class={`notification ${messageVisible ? '' : 'is-hidden'} ${messageTone}`.trim()}>{messageText}</div>
    {/if}

    <DashboardToolbar
      dashboards={config.dashboards}
      {activeTabId}
      {editMode}
      {authenticated}
      internalLinksEnabled={Boolean(activeTab?.enableInternalLinks)}
      {currentLinkMode}
      onSelectTab={setActiveTab}
      onAddTab={() => editor.openAddTabModal()}
      onToggleEdit={toggleEditMode}
      onLinkModeChange={setLinkMode}
      onConfigChange={changeConfig}
      {showMessage}
    />

    <StartpageView
      bind:this={startpageView}
      {editMode}
      dashboard={activeTab}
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

    {#if editMode && !authenticated}
      <LoginView bind:authSetupRequired {showMessage} on:loginsuccess={handleLoginSuccess} />
    {/if}

    <DashboardEditor
      bind:this={editor}
      {config}
      {activeTabId}
      {editMode}
      {authenticated}
      {draftSync}
      onConfigChange={changeConfig}
      onActiveTabChange={(tabId) => (activeTabId = tabId)}
      {showMessage}
    >
      <AccountPane
        slot="account"
        open={accountPaneOpen}
        {authUser}
        {authMustChangePassword}
        {showMessage}
        on:close={() => (accountPaneOpen = false)}
        on:usernamechanged={(e) => { authUser = e.detail.user; }}
        on:passwordchanged={(e) => { authMustChangePassword = Boolean(e.detail.mustChangePassword); if (!authMustChangePassword) accountPaneOpen = false; }}
      />
    </DashboardEditor>

    {#if appVersion && editMode}
      <div class="app-version-badge">v{appVersion}</div>
    {/if}
  </div>
</section>
