// Changes of the layout's tree made by the panel: maximized or not. No host call here.

const PANEL_FIRST = { size: { weight: 2 }, max: 1200 };
const changeNode = (node, id, change) => (node.id === id ? change(node) : node.children ? { ...node, children: node.children.map((child) => changeNode(child, id, change)) } : node);

/** The panel takes the conversation's place. */
export function maximizedLayout(layout, { panel, chat }) {
  const alone = changeNode(layout, chat, (node) => ({ ...node, hidden: true }));
  return changeNode(alone, panel, ({ max: _max, ...node }) => ({ ...node, size: { weight: 1 } }));
}

/** `before`: the panel's own { size, max }, or null when nobody remembers. */
export function restoredLayout(layout, { panel, chat }, before) {
  const together = changeNode(layout, chat, ({ hidden: _hidden, ...node }) => node);
  return changeNode(together, panel, (node) => ({ ...node, ...(before ?? PANEL_FIRST) }));
}
