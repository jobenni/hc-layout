// The panel's tabs as the person arranged them: their order, those closed, their names. No host call here.

/** @typedef {{ order: string[], closed: string[], names: Record<string, string> }} TabChoices */

export const NO_CHOICES = { order: [], closed: [], names: {} };

/** The views in the person's order, with their names; one added later keeps its place after its first neighbor. */
export function arrangedTabs(views, choices) {
  const ids = views.map(({ id }) => id);
  const order = choices.order.filter((id) => ids.includes(id));
  ids.forEach((id, index) => { if (!order.includes(id)) order.splice(index === 0 ? 0 : order.indexOf(ids[index - 1]) + 1, 0, id); });
  return order.map((id) => { const view = views.find((one) => one.id === id); return { ...view, label: choices.names[id] ?? view.label, isClosed: choices.closed.includes(id) }; });
}

/** `id` one place left (-1) or right (1) among the open tabs; the same choices at either end. */
export function movedTab(views, choices, id, by) {
  const tabs = arrangedTabs(views, choices);
  const open = tabs.filter(({ isClosed }) => !isClosed).map((tab) => tab.id);
  const neighbor = open[open.indexOf(id) + by];
  if (neighbor === undefined) return choices;
  const order = tabs.map((tab) => tab.id).filter((one) => one !== id);
  order.splice(order.indexOf(neighbor) + (by > 0 ? 1 : 0), 0, id);
  return { ...choices, order };
}

export const closedTab = (choices, id) => ({ ...choices, closed: [...new Set([...choices.closed, id])] });
export const openedTab = (choices, id) => ({ ...choices, closed: choices.closed.filter((one) => one !== id) });

/** An empty name gives the tab its own back. */
export function renamedTab(choices, id, name) {
  const { [id]: _before, ...names } = choices.names;
  return { ...choices, names: name.trim() ? { ...names, [id]: name.trim() } : names };
}
