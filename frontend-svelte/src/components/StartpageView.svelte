<script>
  import { StartpageCommon, decorateGroups } from '../lib/startpage-common.js';

  export let editMode = false;
  export let dashboard = null;
  export let theme = {};
  export let currentLinkMode = 'external';
  export let loading = true;
  export let loadError = '';
  export let onRetry;

  // Keep the view mounted across mode switches so its search is not an editor draft.
  let searchQuery = '';
  let searchInputEl;

  export function focusSearch() { searchInputEl?.focus(); }

  function buttonResolvedHref(entry, dashboard, mode) {
    const effectiveMode = dashboard?.enableInternalLinks && mode === 'internal' ? 'internal' : 'external';
    const raw = entry?.links && typeof entry.links[effectiveMode] === 'string' ? entry.links[effectiveMode].trim() : '';
    return effectiveMode === 'external' ? StartpageCommon.normalizeExternalLinkHref(raw) : raw;
  }

  function filterGroups(groups, query) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return groups;
    return groups
      .map((item) => ({
        ...item,
        entries: item.entries.filter(({ entry }) => (entry?.name || '').toLocaleLowerCase().includes(normalizedQuery))
      }))
      .filter((item) => item.entries.length);
  }

  $: groups = !editMode && dashboard ? decorateGroups(dashboard, theme) : [];
  $: filteredGroups = filterGroups(groups, searchQuery);
</script>

{#if !editMode}
  <div class="startpage-search">
    <label class="is-sr-only" for="startpageSearchInput">Search buttons</label>
    <input
      id="startpageSearchInput"
      class="input startpage-search-input"
      type="search"
      placeholder="Search buttons by name..."
      autocomplete="off"
      spellcheck="false"
      bind:this={searchInputEl}
      bind:value={searchQuery}
    />
    {#if searchQuery}
      <button
        class="startpage-search-clear"
        type="button"
        aria-label="Clear search"
        on:click={() => { searchQuery = ''; focusSearch(); }}
      >Clear</button>
    {/if}
  </div>

  <div id="startpageContent">
    {#if loading}
      <div class="empty-state">Loading startpage…</div>
    {:else if loadError}
      <div class="empty-state load-error-state">
        <p>{loadError}</p>
        <button class="button is-link is-light mt-3" type="button" on:click={onRetry}>Try again</button>
      </div>
    {:else if !dashboard || !groups.length}
      <div class="empty-state">No groups configured yet. Flip the Edit toggle to add one.</div>
    {:else if !filteredGroups.length}
      <div class="empty-state search-empty-state">No buttons match your search.</div>
    {:else}
      {#each filteredGroups as item (item.group.id)}
        <section class="group-box" class:group-end={item.group?.groupEnd} data-group-id={item.group.id}>
          <h2 class="title is-6 group-title">{item.group?.title || 'Untitled Group'}</h2>
          <div class="columns is-mobile is-multiline entry-grid">
            {#each item.entries as decorated (decorated.entry.id)}
              {@const href = buttonResolvedHref(decorated.entry, dashboard, currentLinkMode)}
              <div class="column is-half-mobile is-one-third-tablet is-one-quarter-desktop" data-button-id={decorated.entry.id}>
                <a
                  class="button is-fullwidth entry-button"
                  href={href || '#'}
                  target={href && dashboard?.openLinksInNewTab !== false ? '_blank' : undefined}
                  rel={href && dashboard?.openLinksInNewTab !== false ? 'noopener noreferrer' : undefined}
                  class:is-static={!href}
                  style={`--entry-btn-base:${decorated.color.base};--entry-btn-hover:${decorated.color.hover};`}
                  on:click={(e) => { if (!href) e.preventDefault(); }}
                >
                  <span class="icon entry-icon">
                    {#if decorated.iconSrc}<img src={decorated.iconSrc} alt={`${decorated.entry?.name || 'Button'} icon`} />{/if}
                  </span>
                  <span class="entry-label">{decorated.entry?.name || 'Unnamed'}</span>
                </a>
              </div>
            {/each}
          </div>
        </section>
      {/each}
    {/if}
  </div>
{/if}
