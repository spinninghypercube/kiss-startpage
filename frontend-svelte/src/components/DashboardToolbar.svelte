<script>
  import { flip } from 'svelte/animate';
  import { DND_FLIP_DURATION_MS, moveItem, sortableTabs } from '../lib/sortable.js';

  export let dashboards = [];
  export let activeTabId = '';
  export let editMode = false;
  export let authenticated = false;
  export let internalLinksEnabled = false;
  export let currentLinkMode = 'external';
  export let onSelectTab;
  export let onAddTab;
  export let onToggleEdit;
  export let onLinkModeChange;
  export let onConfigChange;
  export let showMessage;

  function reorderTabs(event) {
    if (!moveItem(dashboards, event.oldDraggableIndex, event.newDraggableIndex)) return;
    onConfigChange().catch((error) => {
      console.error(error);
      showMessage('Failed to reorder tabs.', 'is-danger');
    });
  }
</script>

<div class="toolbar {editMode ? 'mode-tabs-toolbar' : ''}">
  <div class="tabs is-boxed mode-tabs">
    <div class="mode-tabs-row">
      <div class="mode-tabs-scroll">
        <ul id="mainTabsList" use:sortableTabs={{ enabled: editMode && authenticated, onReorder: reorderTabs }}>
          {#each dashboards as dashboard (dashboard.id)}
            <li
              class={`${dashboard.id === activeTabId ? 'is-active ' : ''}${editMode ? 'tab-sort-item' : ''}`.trim()}
              data-tab-sort-item={editMode ? '' : undefined}
              data-dashboard-id={editMode ? dashboard.id : undefined}
              animate:flip={{ duration: DND_FLIP_DURATION_MS }}
            >
              <a href="/" role="button" on:click|preventDefault={() => onSelectTab(dashboard.id)}>
                {#if editMode && authenticated}
                  <span class="drag-handle tab-drag-handle" title={`Drag to reorder tab ${dashboard.label}`} aria-label={`Drag to reorder tab ${dashboard.label}`}>⋮⋮</span>
                {/if}
                <span class="tab-link-label">{dashboard.label}</span>
              </a>
            </li>
          {/each}
          {#if editMode && authenticated}
            <li class="add-tab">
              <a href="/edit" title="Add tab" aria-label="Add tab" on:click|preventDefault={onAddTab}>+</a>
            </li>
          {/if}
        </ul>
      </div>
    </div>
  </div>

  <div class="toolbar-mode-row">
    {#if !editMode && internalLinksEnabled}
      <div class="toolbar-mode-left">
        <div class="mode-switch startpage-link-mode">
          <span class="mode-switch-label">Use internal links</span>
          <label class="ios-switch" for="linkModeToggle">
            <input id="linkModeToggle" type="checkbox" checked={currentLinkMode === 'internal'} on:change={(e) => onLinkModeChange(e.currentTarget.checked ? 'internal' : 'external')} aria-label="Switch between external and internal links" />
            <span class="ios-switch-slider"></span>
          </label>
        </div>
      </div>
    {/if}
    <div class="toolbar-mode-actions">
      <div class="mode-switch startpage-link-mode nav-edit-mode-toggle" role="button" tabindex="0"
        on:click={(e) => { if (!e.target?.closest?.('.ios-switch')) onToggleEdit(); }}
        on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggleEdit(); } }}>
        <span class="mode-switch-label">Edit</span>
        <label class="ios-switch">
          <input type="checkbox" checked={editMode} on:change={onToggleEdit} aria-label="Toggle Edit" />
          <span class="ios-switch-slider"></span>
        </label>
      </div>
    </div>
  </div>
</div>
