// Where later views go: children of the layout's right panel stack and full pages. A button for one of them shows
// only when the layout holds a block with that id, so adding a view is one file in views/ and one block in the layout.

import { layout, run } from "herdr";
import { noteLeaving } from "../client-history.js";
import { oncePerTurn } from "../ui/per-turn.js";

export const PANEL = "panel";
export const PANEL_STACK = "panel-body";
/** Shows the threads (chat and right panel) or one of PAGES. */
export const MAIN_STACK = "main-stack";
export const THREADS = "threads";
export const TERMINAL_DRAWER = "terminal-drawer";
export const SIDEBAR = "sidebar";

export const PANEL_VIEWS = [
  { id: "diff", label: "Modifications", icon: "file-diff" },
  { id: "files", label: "Fichiers", icon: "folder-tree" },
  { id: "terminals", label: "Terminaux", icon: "square-terminal" },
  { id: "subagents", label: "Sous-agents", icon: "bot" },
  { id: "workflows", label: "Workflows", icon: "workflow" },
];
export const PAGES = [
  { id: "pull-requests", label: "Pull requests", icon: "git-pull-request" },
  { id: "issues", label: "Issues", icon: "circle-dot" },
  { id: "usage", label: "Usage", icon: "gauge" },
  { id: "schedule", label: "Tâches planifiées", icon: "calendar-clock" },
  { id: "settings", label: "Réglages", icon: "settings" },
];

const layoutNow = oncePerTurn(layout);

export function layoutNode(id, node = layoutNow()) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of [...(node.children ?? []), ...(node.floating ?? [])]) {
    const found = layoutNode(id, child);
    if (found) return found;
  }
  return null;
}

export function isShownNode(id) {
  const node = layoutNode(id);
  return node !== null && node.hidden !== true;
}
export const toggleNode = (id) => run("layout.toggle", { id });
export const inLayout = (views) => views.filter((view) => layoutNode(view.id) !== null);

export function openPanelView(id) {
  run("layout.select", { stack: PANEL_STACK, child: id });
  run("layout.show", { id: PANEL });
}

export const shownPage = () => layoutNode(MAIN_STACK)?.active ?? THREADS;
/** Shows a page without a trace of the one left: openPage() is the one to call. */
export const showPage = (id) => run("layout.select", { stack: MAIN_STACK, child: id });

/** The page takes the keyboard, for its own keys; back on the threads, the message does. */
export function openPage(id) {
  if (shownPage() !== id) noteLeaving(shownPage());
  showPage(id);
  run(id === THREADS ? "benni-code.focus-composer" : "benni-code.focus-page");
}
export const openThreads = () => openPage(THREADS);
