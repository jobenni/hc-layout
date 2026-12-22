// Opens the panel by itself on what the thread shown just gained, when the person asked for it in the settings.
// The conversation's copy calls it at each answer: watchPanel(this.detail). A panel already open on something is
// being read: it stays as it is.

import { PANEL, PANEL_STACK, THREADS, isShownNode, layoutNode, openPanelView, shownPage } from "./chat-panels.js";
import { openPullRequest } from "./pull-requests-open.js";
import { preference } from "./settings-preferences.js";
import { PanelWatch } from "./side-auto-open-model.js";

const watch = new PanelWatch();

const OPENS = {
  pullRequest: { wanted: "openOnPullRequest", open: ({ summary }) => openPullRequest({ project: summary.project, ...summary.pullRequest }) },
  diff: { wanted: "openOnDiff", open: () => openPanelView("diff") },
  subagent: { wanted: "openOnSubagent", open: () => openPanelView("subagents") },
};

const isPanelFree = () => shownPage() === THREADS && (!isShownNode(PANEL) || layoutNode(PANEL_STACK)?.active === "panel-start");

/** @param {import("../engine/protocol.d.ts").ThreadDetail | null} detail */
export function watchPanel(detail) {
  if (!detail) return;
  const [news] = watch.observe(detail).filter((kind) => preference(OPENS[kind].wanted));
  if (news && isPanelFree()) OPENS[news].open(detail);
}
