export const DND_FLIP_DURATION_MS = 160;

export function moveItem(items, oldIndex, newIndex, target = items) {
  if (!items?.[oldIndex] || newIndex == null || newIndex < 0 ||
      newIndex >= target.length + (target === items ? 0 : 1) ||
      (items === target && oldIndex === newIndex)) return false;
  const [item] = items.splice(oldIndex, 1);
  target.splice(newIndex, 0, item);
  return true;
}

export function moveDirection(event, horizontal = false) {
  if (!event.altKey) return 0;
  const [previous, next] = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  if (event.key !== previous && event.key !== next) return 0;
  event.preventDefault();
  return event.key === previous ? -1 : 1;
}
