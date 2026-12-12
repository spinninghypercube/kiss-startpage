import { tick } from 'svelte';

// Use the browser's modal stack for inert siblings, Escape and focus return.
export function dialog(node, options) {
  async function update({ open, focus }) {
    if (!open) {
      if (node.open) node.close();
      return;
    }
    if (node.open) return;
    // Let the dialog's active class and conditional fields render before WebKit
    // runs its initial focus steps.
    await tick();
    if (!node.isConnected || !node.classList.contains('is-active') || node.open) return;
    node.showModal();
    node.querySelector(focus)?.focus();
  }
  update(options);
  return { update, destroy: () => node.close() };
}
