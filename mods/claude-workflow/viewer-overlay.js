import { layout, settings, openOverlay, closeOverlay, shared, setShared } from "herdr";

const OPEN_VIEWER_KEY = "claude-workflow.viewer";

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function pxOf(node, fallback) {
  return node?.size?.px ?? fallback;
}

/** Where the viewer window covers the tab area (`main`): `at` in window pixels, the size at zoom 1. */
export function tabAreaPlacement() {
  const root = layout();
  const zoom = Number(settings().zoom) || 1;
  const sidebar = findNode(root, "sidebar");
  const workBody = findNode(root, "work-body");
  const panel = findNode(root, "panel");
  const padding = workBody?.padding ?? 8;
  const gap = workBody?.gap ?? 8;
  const left = (sidebar && !sidebar.hidden ? pxOf(sidebar, 268) : 0) + padding;
  const top = pxOf(findNode(root, "tabs"), 42) + padding;
  const right = padding + (panel && !panel.hidden ? pxOf(panel, 368) + gap : 0);
  const viewport = globalThis.window.viewport_size();
  return {
    at: { x: Math.round(left * zoom), y: Math.round(top * zoom) },
    width: Math.round(viewport.width / zoom - (left + right)),
    height: Math.round(viewport.height / zoom - (top + padding)),
  };
}

export function samePlacement(a, b) {
  return Boolean(a && b) && a.at.x === b.at.x && a.at.y === b.at.y && a.width === b.width && a.height === b.height;
}

/** Opens the viewer over the tab area, replacing the one already open (one viewer at a time). */
export function openViewer(viewerProps) {
  const placement = tabAreaPlacement();
  const previous = shared(OPEN_VIEWER_KEY);
  // A frameless window over the whole tab area: the viewer veils it and centers its card.
  // Not a popup: a popup is capped below the size asked for.
  const overlay = openOverlay({
    mod: "claude-workflow",
    kind: "window",
    frame: "none",
    props: { ...viewerProps, role: "viewer", placement },
    ...placement,
  });
  if (typeof previous === "string") closeOverlay(previous);
  setShared(OPEN_VIEWER_KEY, overlay);
}
