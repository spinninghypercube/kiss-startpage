<script>
  import { flip } from 'svelte/animate';
  import { tick } from 'svelte';
  import { DND_FLIP_DURATION_MS, moveDirection, moveItem } from '../lib/reorder.js';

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
  export let sortableTabs;
  let strip;

  function enableReorder(node, enabled) {
    let active;
    function update(next) {
      if (next && !active) active = sortableTabs(node, { enabled: true, onReorder: reorderTabs });
      if (!next && active) { active.destroy(); active = null; }
    }
    update(enabled);
    return { update, destroy: () => active?.destroy() };
  }

  async function revealActive() {
    await tick();
    const active = strip?.querySelector('.is-active');
    if (!active) return;
    const bounds = strip.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
  }

  $: { activeTabId; dashboards; editMode; authenticated; revealActive(); }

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
      <div class="mode-tabs-scroll" bind:this={strip}>
        <ul id="mainTabsList" aria-label="Dashboards" use:enableReorder={editMode && authenticated}>
          {#each dashboards as dashboard, index (dashboard.id)}
            <li
              class={`${dashboard.id === activeTabId ? 'is-active ' : ''}${editMode ? 'tab-sort-item' : ''}`.trim()}
              data-tab-sort-item={editMode ? '' : undefined}
              data-dashboard-id={editMode ? dashboard.id : undefined}
              animate:flip={{ duration: DND_FLIP_DURATION_MS }}
            >
              <a href="/" role="button" aria-pressed={dashboard.id === activeTabId} aria-label={dashboard.label}
                title={editMode ? 'Alt + Left/Right to reorder' : dashboard.label}
                on:keydown={(e) => {
                  if (e.key === ' ') { e.preventDefault(); onSelectTab(dashboard.id); }
                  if (!editMode || !authenticated) return;
                  const direction = moveDirection(e, true);
                  if (direction) reorderTabs({ oldDraggableIndex: index, newDraggableIndex: index + direction });
                }}
                on:click|preventDefault={() => onSelectTab(dashboard.id)}>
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
      <slot />
      <label class="mode-switch startpage-link-mode nav-edit-mode-toggle">
        <span class="mode-switch-label">Edit</span>
        <span class="ios-switch">
          <input type="checkbox" checked={editMode} on:click|preventDefault={onToggleEdit} />
          <span class="ios-switch-slider"></span>
        </span>
      </label>
    </div>
  </div>
</div>
