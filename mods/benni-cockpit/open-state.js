// Whether the Cockpit column is open survives a restart through shared("benni.cockpit.open"), in case
// Herdr's saved clicks do not keep it: the worker applies the saved state once at start, then
// mirrors every toggle it sees. Plain values in and out.

export function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * saved: shared("benni.cockpit.open"); node: the layout's `cockpit` node; restored: whether the
 * saved state was already applied. Returns the command to run (`layout.show` or `layout.hide`), the
 * value to publish (null: none) and the new `restored`.
 */
export function openStateStep({ saved, node, restored }) {
  if (!node) return { command: null, publish: null, restored };
  const open = !node.hidden;
  if (!restored && typeof saved === "boolean" && saved !== open) {
    return { command: saved ? "layout.show" : "layout.hide", publish: null, restored: true };
  }
  return { command: null, publish: saved === open ? null : open, restored: true };
}
