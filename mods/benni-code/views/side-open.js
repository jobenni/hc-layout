// Opens something beside the conversation, as a tab of the panel, from any view. Without the « side » block in the
// layout, each goes where it went before: its page, or the conversation's place.
//
//   openSide(tab)                 a tab of side-tabs-model.js
//   openForgeItem(kind, item)     a pull request or an issue: beside the thread, or in its page, as the person chose
//   openSideThread({ id, title }) another conversation: beside, or in place of the one shown
//
// The tabs are shared by the copies of this mod and kept by Herdr; the panel's copy hears of a new one through the
// command, or at its first answer when it has just appeared.

import { run, setShared, shared } from "herdr";
import { currentPlace, openThread } from "../client-navigation.js";
import { THREADS, layoutNode, openPanelView, openThreads, shownPage } from "./chat-panels.js";
import { preference } from "./settings-preferences.js";
import { NO_TABS, forgeTab, keptTabs, threadTab, withTab } from "./side-tabs-model.js";

export const SIDE = "side";
export const SIDE_ASKED = "side-asked";
const KEY = "benni-code.sideTabs";

const placeKey = () => { const place = currentPlace(); return place.kind === "thread" ? place.id : "new"; };
export const sideTabs = () => shared(KEY)?.[placeKey()] ?? NO_TABS;
export const keepSideTabs = (tabs) => setShared(KEY, keptTabs(shared(KEY) ?? {}, placeKey(), tabs));
export const canOpenSide = () => layoutNode(SIDE) !== null;

export function openSide(tab) {
  keepSideTabs(withTab(sideTabs(), tab));
  if (shownPage() !== THREADS) openThreads();
  openPanelView(SIDE);
  run(`benni-code.${SIDE_ASKED}`);
}

/** True when it went beside the thread; false: the caller shows it in its page. Without a thread, nothing is beside. */
export function openForgeItem(kind, item) {
  if (!canOpenSide() || currentPlace().kind !== "thread" || shownPage() !== THREADS || preference("pullOpensIn") !== "panel") return false;
  openSide(forgeTab(kind, item));
  return true;
}

export function openSideThread({ id, title }) {
  if (canOpenSide() && currentPlace().kind === "thread" && preference("sideThreadIn") === "panel") openSide(threadTab({ id, title }));
  else openThread(id);
}
