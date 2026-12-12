<script>
  import { resolveLink, decorateGroups } from '../lib/startpage-common.js';

  export let editMode = false;
  export let dashboard = null;
  export let dashboards = [];
  export let theme = {};
  export let currentLinkMode = 'external';
  export let loading = true;
  export let loadError = '';
  export let onRetry;

  // Keep the view mounted across mode switches so its search is not an editor draft.
  let searchQuery = '';
  let searchInputEl;
  let results;
  let allTabs = false;

  export function focusSearch() { searchInputEl?.focus(); }

  function buttonResolvedHref(entry, dashboard, mode) {
    const effectiveMode = dashboard?.enableInternalLinks && mode === 'internal' ? 'internal' : 'external';
    const raw = entry?.links && typeof entry.links[effectiveMode] === 'string' ? entry.links[effectiveMode].trim() : '';
    return resolveLink(raw, effectiveMode);
  }

  function openSingleResult(event) {
    if (event.key !== 'Enter' || event.isComposing || !searchQuery.trim()) return;
    const links = results.querySelectorAll('a.entry-button[href]');
    if (links.length === 1) links[0].click();
  }

  function filterGroups(groups, query) {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return groups.filter(item => item.entries.length);
    return groups
      .map((item) => ({
        ...item,
        entries: item.entries.filter(({ entry }) => (entry?.name || '').toLocaleLowerCase().includes(normalizedQuery))
      }))
      .filter((item) => item.entries.length);
  }

  $: if (!searchQuery.trim()) allTabs = false;
  $: groups = !editMode && dashboard ? (allTabs ? dashboards : [dashboard]).flatMap(tab =>
    decorateGroups(tab, theme).map(item => ({ ...item, tab }))) : [];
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
      on:keydown={openSingleResult}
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

  {#if searchQuery.trim() && dashboards.length > 1}
    <div class="search-scope">
      <span>{allTabs ? 'All tabs' : `In ${dashboard?.label}`}</span>
      <button class="button is-small" type="button" on:click={() => { allTabs = !allTabs; focusSearch(); }}>
        {allTabs ? 'Search current tab' : 'Search all tabs'}
      </button>
    </div>
  {/if}

  <div id="startpageContent" bind:this={results}>
    {#if loading}
      <div class="empty-state">Loading startpage…</div>
    {:else if loadError}
      <div class="empty-state load-error-state">
        <p>{loadError}</p>
        <button class="button is-link is-light mt-3" type="button" on:click={onRetry}>Try again</button>
      </div>
    {:else if !filteredGroups.length && !searchQuery.trim()}
      <div class="empty-state">No buttons yet. Turn on Edit to add one.</div>
    {:else if !filteredGroups.length}
      <div class="empty-state search-empty-state">No buttons match your search.</div>
    {:else}
      {#each filteredGroups as item (JSON.stringify([item.tab.id, item.group.id]))}
        <section class="group-box" class:group-end={item.group?.groupEnd} data-group-id={item.group.id}>
          <h2 class="title is-6 group-title">{allTabs ? `${item.tab.label} / ` : ''}{item.group?.title || 'Untitled Group'}</h2>
          <div class="columns is-mobile is-multiline entry-grid">
            {#each item.entries as decorated (decorated.entry.id)}
              {@const href = buttonResolvedHref(decorated.entry, item.tab, currentLinkMode)}
              <div class="column is-half-mobile is-one-third-tablet is-one-quarter-desktop" data-button-id={decorated.entry.id}>
                <a
                  class="button is-fullwidth entry-button"
                  href={href || undefined}
                  aria-disabled={!href}
                  title={href || 'No URL for this link mode'}
                  target={href && item.tab.openLinksInNewTab !== false ? '_blank' : undefined}
                  rel={href && item.tab.openLinksInNewTab !== false ? 'noopener noreferrer' : undefined}
                  class:is-static={!href}
                  style={`--entry-btn-base:${decorated.color.base};--entry-btn-hover:${decorated.color.hover};`}
                >
                  <span class="icon entry-icon">
                    {#if decorated.iconSrc}<img src={decorated.iconSrc} alt="" />{/if}
                  </span>
                  <span class="entry-label">{decorated.entry?.name || 'Unnamed'}</span>
                  {#if !href}<small> · No URL</small>{/if}
                </a>
              </div>
            {/each}
          </div>
        </section>
      {/each}
    {/if}
  </div>
{/if}
