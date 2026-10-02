import Sortable from 'sortablejs';

export const DND_FLIP_DURATION_MS = 160;

export function moveItem(items, oldIndex, newIndex) {
  if (!Array.isArray(items) || oldIndex == null || newIndex == null || oldIndex === newIndex) return false;
  const [item] = items.splice(oldIndex, 1);
  if (!item) return false;
  items.splice(newIndex, 0, item);
  return true;
}

// Svelte actions own only Sortable's DOM lifecycle. The editor owns data mutations.
export function sortableTabs(node, options) {
  const sortable = Sortable.create(node, {
    animation: DND_FLIP_DURATION_MS,
    draggable: 'li.tab-sort-item[data-dashboard-id]',
    handle: '.tab-drag-handle',
    forceFallback: true,
    disabled: !options.enabled,
    onEnd: (event) => options.onReorder(event)
  });
  return {
    update(nextOptions) { options = nextOptions; sortable.option('disabled', !options.enabled); },
    destroy() { sortable.destroy(); }
  };
}

export function sortableGroups(node, onReorder) {
  const sortable = Sortable.create(node, {
    group: { name: 'kiss-groups', pull: false, put: false },
    animation: DND_FLIP_DURATION_MS,
    draggable: 'section[data-group-sort-item][data-group-id]',
    handle: '.group-drag-handle',
    scroll: true,
    scrollSensitivity: 100,
    scrollSpeed: 10,
    onEnd: (event) => onReorder(event)
  });
  return { destroy() { sortable.destroy(); } };
}

export function sortableButtons(node, onReorder) {
  const sortable = Sortable.create(node, {
    group: { name: 'kiss-buttons', pull: true, put: true },
    animation: DND_FLIP_DURATION_MS,
    draggable: 'div[data-button-sort-item][data-button-id]',
    handle: '.button-drag-handle',
    scroll: true,
    scrollSensitivity: 100,
    scrollSpeed: 10,
    forceFallback: true,
    fallbackOnBody: true,
    onEnd: (event) => onReorder(event)
  });
  return { destroy() { sortable.destroy(); } };
}
