<script>
  import { flip } from 'svelte/animate';
  import { tick } from 'svelte';
  import { dialog } from '../lib/dialog.js';
  import { MAX_CONFIG_BYTES } from '../lib/api.js';
  import { makeSafeTabId, createId } from '../lib/config.js';
  import { decorateGroups } from '../lib/startpage-common.js';
  import { THEME_DEFAULTS, contrastBorder, normalizeHexColor, normalizeHexColorLoose } from '../lib/theme.js';
  import { sortableButtons, sortableGroups } from '../lib/sortable.js';
  import { DND_FLIP_DURATION_MS, moveDirection, moveItem } from '../lib/reorder.js';
  import ButtonModal from './ButtonModal.svelte';
  import TabSettings from './TabSettings.svelte';

  export let config;
  export let activeTabId = '';
  export let editMode = false;
  export let authenticated = false;
  export let draftSync = 0;
  export let onConfigChange;
  export let onActiveTabChange;
  export let showMessage;

  // Retain the last suggested/submitted preset name across editor remounts,
  // but not an unsubmitted name typed only inside ThemeEditor.
  let themePresetName = '';
  let showThemeEditor = false;
  let settings;
  let dashboard = null;
  let actionModal = {
    open: false, mode: '', tabId: '', groupId: '', buttonId: '',
    title: 'Add Group', text: 'Create a new group.', titleLabel: 'Group Title',
    titlePlaceholder: 'New Group', titleValue: '', titleFieldVisible: true,
    confirmLabel: 'Add Group', confirmTone: 'is-link'
  };
  let buttonModalOpen = false;
  let entryBudget = 0;
  let actionError = '';
  let buttonModalIsNew = false;
  let buttonModalGroupId = '';
  let buttonModalButtonId = '';
  let buttonModalInitialData = { name: '', icon: '', externalUrl: '', internalUrl: '', iconData: '', iconMeta: null };

  function getTabIndex(tabId) {
    return config.dashboards.findIndex((tab) => tab.id === tabId);
  }

  function getActiveTab() {
    return config.dashboards[getTabIndex(activeTabId)] || null;
  }

  async function updateGroupTitle(group, nextTitle) {
    const trimmed = (nextTitle || '').trim();
    if (!trimmed) { showMessage('Group title cannot be empty.', 'is-danger'); settings?.syncDrafts(); return; }
    if (group.title === trimmed) return;
    group.title = trimmed;
    await onConfigChange();
  }

  function getGroupButtonSolidColor(group) {
    return normalizeHexColor(group?.buttonSolidColor) || normalizeHexColor(config.theme.buttonSolidColor) || THEME_DEFAULTS.buttonSolidColor;
  }

  function setGroupButtonSolidColor(group, value, commit = false) {
    group.buttonSolidColor = normalizeHexColorLoose(value) || getGroupButtonSolidColor(group);
    const pending = onConfigChange({ save: commit });
    if (commit) pending.catch((err) => { console.error(err); showMessage('Failed to update tab settings.', 'is-danger'); });
  }

  function openActionModal(options) {
    actionError = '';
    actionModal = { ...actionModal, ...options, open: true };
  }

  function closeActionModal() {
    actionModal = { ...actionModal, open: false, mode: '', tabId: '', groupId: '', buttonId: '' };
  }

  export function openAddTabModal() {
    openActionModal({
      mode: 'add-tab', title: 'Add Tab', text: 'Create a new tab.',
      titleLabel: 'Tab Title', titlePlaceholder: `Tab ${config.dashboards.length + 1}`,
      titleValue: '', titleFieldVisible: true, confirmLabel: 'Add Tab', confirmTone: 'is-link'
    });
  }

  function openAddGroupModal() {
    openActionModal({
      mode: 'add-group', tabId: activeTabId, title: 'Add Group',
      text: 'Create a new group.', titleLabel: 'Group Title', titlePlaceholder: 'New Group',
      titleValue: '', titleFieldVisible: true, confirmLabel: 'Add Group', confirmTone: 'is-link'
    });
  }

  function openDeleteGroupModal(group) {
    const dashboard = getActiveTab();
    if (!dashboard || !group) return;
    openActionModal({
      mode: 'delete-group', tabId: dashboard.id, groupId: group.id,
      title: 'Delete Group', text: `Delete group "${group.title}" and all buttons?`,
      titleValue: '', titleFieldVisible: false, confirmLabel: 'Delete Group', confirmTone: 'is-danger'
    });
  }

  function openDeleteTabModal() {
    const dashboard = getActiveTab();
    if (!dashboard) return;
    openActionModal({
      mode: 'delete-tab', tabId: dashboard.id, title: 'Delete Tab',
      text: `Delete tab "${dashboard.label}" and all its groups/buttons?`,
      titleValue: '', titleFieldVisible: false, confirmLabel: 'Delete Tab', confirmTone: 'is-danger'
    });
  }

  function openDeleteButtonModal(groupId, buttonId, buttonName) {
    openActionModal({
      mode: 'delete-button', tabId: activeTabId, groupId, buttonId,
      title: 'Delete Button', text: `Delete button "${buttonName}"?`,
      titleValue: '', titleFieldVisible: false, confirmLabel: 'Delete Button', confirmTone: 'is-danger'
    });
  }

  async function confirmActionModal() {
    showMessage('');
    const mode = actionModal.mode;

    if (mode === 'add-tab') {
      const label = (actionModal.titleValue || '').trim() || `Tab ${config.dashboards.length + 1}`;
      const dashboard = { id: makeSafeTabId(label), label, enableInternalLinks: false, openLinksInNewTab: true, showLinkModeToggle: true, themePresets: [], groups: [] };
      const existingIds = new Set(config.dashboards.map((tab) => tab.id));
      let id = dashboard.id; let n = 2;
      while (!id || existingIds.has(id)) { id = `${dashboard.id || 'tab'}-${n}`; n += 1; }
      dashboard.id = id;
      config.dashboards.push(dashboard);
      onActiveTabChange(dashboard.id);
    } else if (mode === 'add-group') {
      const title = (actionModal.titleValue || '').trim();
      if (!title) { actionError = 'Group title cannot be empty.'; return; }
      const dashboard = getActiveTab();
      if (!dashboard) { closeActionModal(); showMessage('Tab not found.', 'is-danger'); return; }
      dashboard.groups.push({ id: createId('group'), title, groupEnd: true, entries: [] });
    } else if (mode === 'delete-group') {
      const dashboard = config.dashboards[getTabIndex(actionModal.tabId)];
      if (!dashboard) { closeActionModal(); showMessage('Tab not found.', 'is-danger'); return; }
      const groupIndex = dashboard.groups.findIndex((group) => group.id === actionModal.groupId);
      if (groupIndex < 0) { closeActionModal(); showMessage('Group not found.', 'is-danger'); return; }
      dashboard.groups.splice(groupIndex, 1);
    } else if (mode === 'delete-button') {
      const dashboard = config.dashboards[getTabIndex(actionModal.tabId)];
      if (!dashboard) { closeActionModal(); showMessage('Tab not found.', 'is-danger'); return; }
      const group = dashboard.groups.find((group) => group.id === actionModal.groupId);
      if (!group) { closeActionModal(); showMessage('Group not found.', 'is-danger'); return; }
      const buttonIndex = group.entries.findIndex((entry) => entry.id === actionModal.buttonId);
      if (buttonIndex < 0) { closeActionModal(); showMessage('Button not found.', 'is-danger'); return; }
      group.entries.splice(buttonIndex, 1);
      buttonModalOpen = false;
    } else if (mode === 'delete-tab') {
      if (config.dashboards.length <= 1) { closeActionModal(); showMessage('At least one tab is required.', 'is-danger'); return; }
      const index = getTabIndex(actionModal.tabId);
      if (index < 0) { closeActionModal(); showMessage('Tab not found.', 'is-danger'); return; }
      config.dashboards.splice(index, 1);
      if (activeTabId === actionModal.tabId) onActiveTabChange(config.dashboards[0]?.id || '');
    } else {
      return;
    }
    closeActionModal();
    await onConfigChange();
  }

  function openButtonModal(groupId, buttonId = '') {
    const dashboard = getActiveTab();
    const group = dashboard?.groups?.find((item) => item.id === groupId);
    if (!group) { showMessage('Group not found.', 'is-danger'); return; }
    let buttonEntry = null;
    if (buttonId) {
      buttonEntry = group.entries.find((item) => item.id === buttonId) || null;
      if (!buttonEntry) { showMessage('Button not found.', 'is-danger'); return; }
    }
    buttonModalIsNew = !buttonId;
    buttonModalGroupId = groupId;
    buttonModalButtonId = buttonId || createId('button');
    buttonModalInitialData = {
      name: buttonEntry?.name || '', icon: buttonEntry?.icon || '',
      externalUrl: buttonEntry?.links?.external || '', internalUrl: buttonEntry?.links?.internal || '',
      iconData: buttonEntry?.iconData || '', iconMeta: buttonEntry?.iconMeta || null
    };
    const bytes = new Blob([JSON.stringify({ config, revision: '0'.repeat(64) })]).size;
    // Measure the rest of the dashboard once; typing only remeasures the draft.
    entryBudget = MAX_CONFIG_BYTES - bytes + (buttonEntry
      ? new Blob([JSON.stringify(buttonEntry)]).size
      : group.entries.length ? -1 : 0);
    buttonModalOpen = true;
  }

  async function handleButtonModalSave(event) {
    showMessage('');
    const group = getActiveTab()?.groups.find(item => item.id === buttonModalGroupId);
    if (!group) { showMessage('Group not found.', 'is-danger'); return; }
    const index = buttonModalIsNew ? group.entries.length : group.entries.findIndex(entry => entry.id === buttonModalButtonId);
    if (index < 0) { showMessage('Button not found.', 'is-danger'); return; }
    group.entries[index] = event.detail;
    buttonModalOpen = false;
    await onConfigChange();
  }

  function saveDndChange(errorMessage) {
    onConfigChange().catch((error) => {
      console.error(error);
      showMessage(errorMessage, 'is-danger');
    });
  }

  function reorderGroups(event) {
    const dashboard = getActiveTab();
    if (!dashboard || !moveItem(dashboard.groups, event.oldDraggableIndex, event.newDraggableIndex)) return;
    saveDndChange('Failed to reorder groups.');
  }

  function reorderButtons(event) {
    const dashboard = getActiveTab();
    const source = dashboard?.groups?.find((group) => group.id === event.from?.dataset?.groupId);
    const target = dashboard?.groups?.find((group) => group.id === event.to?.dataset?.groupId);
    if (!source || !target || event.oldDraggableIndex == null || event.newDraggableIndex == null) return;
    if (!moveItem(source.entries, event.oldDraggableIndex, event.newDraggableIndex, target.entries)) return;
    saveDndChange('Failed to reorder buttons.');
  }

  async function moveButton(event, groupIndex, index) {
    const direction = moveDirection(event);
    if (!direction) return;
    const source = dashboard.groups[groupIndex];
    const target = event.shiftKey ? dashboard.groups[groupIndex + direction] : source;
    if (!target) return;
    const next = target === source ? index + direction : target.entries.length;
    if (!moveItem(source.entries, index, next, target.entries)) return;
    saveDndChange('Failed to reorder buttons.');
    await tick();
    const row = document.querySelectorAll('#groupsEditor [data-button-sort-container]')[dashboard.groups.indexOf(target)];
    row?.querySelectorAll('.entry-preview-button')[next]?.focus();
  }

  $: enabled = editMode && authenticated;
  $: { config; activeTabId; dashboard = getActiveTab(); }
  $: editorGroups = enabled ? decorateGroups(dashboard, config.theme) : [];
  $: themeButtonMode = config.theme.buttonColorMode;
  $: if (!editMode) {
    showThemeEditor = false;
    buttonModalOpen = false;
    closeActionModal();
  }
</script>

{#if enabled}
  <div id="editorPane">
    <TabSettings
      bind:this={settings}
      {config}
      {dashboard}
      {draftSync}
      bind:showThemeEditor
      bind:themePresetName
      {onConfigChange}
      onDeleteTab={openDeleteTabModal}
      {showMessage}
    />

    <div id="groupsEditor" use:sortableGroups={reorderGroups}>
      {#each editorGroups as row, groupIndex (row.group.id)}
        <section
          class={`box group-box ${row.group.groupEnd ? 'group-end' : ''}`.trim()}
          data-group-sort-item=""
          data-group-id={row.group.id}
          animate:flip={{ duration: DND_FLIP_DURATION_MS }}
        >
          <div class="group-head">
            <div class="group-head-main">
              <button type="button" class="drag-handle group-drag-handle" title="Drag or press Alt + Up/Down" aria-label={`Drag to reorder group ${row.group.title || 'group'}`}
                on:keydown={(e) => {
                  const direction = moveDirection(e);
                  if (direction) reorderGroups({ oldDraggableIndex: groupIndex, newDraggableIndex: groupIndex + direction });
                }}>⋮⋮</button>
              <input
                type="text" class="input group-title-input" maxlength="80"
                value={row.group.title} placeholder="Group title" aria-label="Group title"
                on:keydown={(e)=> e.key === 'Enter' && e.currentTarget.blur()}
                on:blur={(e)=> updateGroupTitle(row.group, e.currentTarget.value).catch((err) => { console.error(err); showMessage('Failed to update group title.', 'is-danger'); })}
              />
              {#if themeButtonMode === 'solid-per-group'}
                <div class="group-button-color-inline">
                  <span class="group-button-color-inline-label">Button Color</span>
                  <input type="color" aria-label={`Button color for group ${row.group.title || 'group'}`} value={getGroupButtonSolidColor(row.group)} style="border: 2px solid {contrastBorder(getGroupButtonSolidColor(row.group))};" on:input={(e)=> setGroupButtonSolidColor(row.group, e.currentTarget.value, false)} on:change={(e)=> setGroupButtonSolidColor(row.group, e.currentTarget.value, true)} />
                  <input class="input" type="text" maxlength="7" inputmode="text" placeholder={THEME_DEFAULTS.buttonSolidColor} value={getGroupButtonSolidColor(row.group)} on:keydown={(e)=> e.key === 'Enter' && e.currentTarget.blur()} on:input={(e)=> { const normalized = normalizeHexColorLoose(e.currentTarget.value); if (normalized) setGroupButtonSolidColor(row.group, normalized, false); }} on:blur={(e)=> setGroupButtonSolidColor(row.group, e.currentTarget.value, true)} aria-label={`Button color code for group ${row.group.title || 'group'}`} />
                </div>
              {/if}
              <button type="button" class="button is-danger is-light is-small group-delete-btn" on:click={() => openDeleteGroupModal(row.group)}>Delete group</button>
            </div>
          </div>

          <div class="columns is-mobile is-multiline entry-grid" data-button-sort-container="" data-group-id={row.group.id} use:sortableButtons={reorderButtons}>
            {#each row.entries as cell, index (cell.entry.id)}
              <div
                class="column is-full-mobile is-one-third-tablet is-one-quarter-desktop"
                data-button-sort-item=""
                data-button-id={cell.entry.id}
              >
                <div class="entry-admin-card">
                  <button
                    type="button" class="button is-fullwidth entry-preview-button"
                    title="Edit · Alt + Up/Down to reorder · Alt + Shift + Up/Down to move between groups"
                    on:keydown={(e) => moveButton(e, groupIndex, index)}
                    aria-label={`Edit button ${cell.entry.name}`}
                    style={`--entry-btn-base:${cell.color.base};--entry-btn-hover:${cell.color.hover};`}
                    on:click={() => openButtonModal(row.group.id, cell.entry.id)}
                  >
                    <span class="drag-handle button-drag-handle" title={`Drag to reorder button ${cell.entry.name || 'button'}`} aria-label={`Drag to reorder button ${cell.entry.name || 'button'}`}>⋮⋮</span>
                    <span class="icon entry-icon">{#if cell.iconSrc}<img src={cell.iconSrc} alt="" />{/if}</span>
                    <span class="entry-label">{cell.entry.name}</span>
                    <span class="entry-preview-edit-icon" aria-hidden="true">✎</span>
                  </button>
                </div>
              </div>
            {/each}
            <div class="column is-full-mobile is-one-third-tablet is-one-quarter-desktop" data-entry-add-slot="">
              <div class="entry-admin-card">
                <button type="button" class="button is-fullwidth entry-add-button" title="Add button" aria-label="Add button" on:click={() => openButtonModal(row.group.id)}>+</button>
              </div>
            </div>
          </div>
        </section>
      {/each}
    </div>

    <div class="box panel-box group-add-panel">
      <button id="addGroupBtn" class="button is-fullwidth group-add-panel-button" type="button" title="Add group" aria-label="Add group" on:click={openAddGroupModal}>+</button>
    </div>
  </div>
{/if}

{#if editMode}
  <ButtonModal
    open={buttonModalOpen}
    isNew={buttonModalIsNew}
    groupId={buttonModalGroupId}
    buttonId={buttonModalButtonId}
    initialData={buttonModalInitialData}
    {entryBudget}
    internalLinksEnabled={Boolean(dashboard?.enableInternalLinks)}
    on:close={() => (buttonModalOpen = false)}
    on:save={(e) => handleButtonModalSave(e).catch((err) => { console.error(err); showMessage('Failed to save button.', 'is-danger'); })}
    on:deleterequest={(e) => openDeleteButtonModal(e.detail.groupId, e.detail.buttonId, e.detail.buttonName)}
  />

  <slot name="account" />

  <dialog id="groupActionModal" class="modal" class:is-active={actionModal.open} aria-label={actionModal.title}
    use:dialog={{ open: actionModal.open, focus: actionModal.titleFieldVisible ? '#groupActionModalTitleInput' : 'footer button' }}
    on:cancel|preventDefault={closeActionModal}>
    <button type="button" tabindex="-1" class="modal-background" aria-label="Close dialog" on:click={closeActionModal}></button>
    <div class="modal-card">
      <header class="modal-card-head">
        <p class="modal-card-title">{actionModal.title}</p>
      </header>
      <section class="modal-card-body">
        <p class="mb-3">{actionModal.text}</p>
        {#if actionError}<p role="alert">{actionError}</p>{/if}
        <div class={`field ${actionModal.titleFieldVisible ? '' : 'is-hidden'}`.trim()}>
          <label class="label" for="groupActionModalTitleInput">{actionModal.titleLabel}</label>
          <input id="groupActionModalTitleInput" class="input" type="text" maxlength="80" placeholder={actionModal.titlePlaceholder} bind:value={actionModal.titleValue} on:keydown={(e)=> { if (e.key === 'Enter') { e.preventDefault(); confirmActionModal().catch((err) => { console.error(err); showMessage('Action failed.', 'is-danger'); }); } }} />
        </div>
      </section>
      <footer class="modal-card-foot is-justify-content-flex-end">
        <div class="buttons">
          <button class="button" type="button" on:click={closeActionModal}>Cancel</button>
          <button class={`button ${actionModal.confirmTone}`.trim()} type="button" on:click={() => confirmActionModal().catch((err) => { console.error(err); showMessage('Action failed.', 'is-danger'); })}>{actionModal.confirmLabel}</button>
        </div>
      </footer>
    </div>
  </dialog>
{/if}
