// The areas of the window F6 goes through, in the order they stand on screen, and which one has the keyboard. Each
// area's screen takes the keyboard itself when it hears « focus-<area> ».

import { run } from "herdr";
import { PANEL, SIDEBAR, TERMINAL_DRAWER, THREADS, isShownNode, shownPage } from "./views/chat-panels.js";

/** Shared by every copy: the area last given the keyboard, and whether F6 did it, which draws a ring around it. */
const keyboard = { area: null, byKey: false };

export const areaWithKeyboard = () => keyboard.area;
export const wasReachedByKey = () => keyboard.byKey;
/** The area left redraws without its cursor or its ring. */
function give(area, byKey) {
  const hadMark = keyboard.byKey || keyboard.area === "sidebar";
  const isSame = keyboard.area === area;
  Object.assign(keyboard, { area, byKey });
  if (hadMark && !isSame) run("benni-code.changed");
}
export const noteArea = (area) => give(area, false);
/** For an area that takes the keyboard when asked: how it was reached stays known. */
export const confirmArea = (area) => { if (keyboard.area !== area) give(area, false); };

/** `hasThread`: a conversation is on screen, not the new thread screen. */
export function areasShown({ hasThread }) {
  const isOnThreads = shownPage() === THREADS;
  return [
    isShownNode(SIDEBAR) && "sidebar",
    !isOnThreads && "page",
    isOnThreads && isShownNode("chat") && hasThread && "conversation",
    isOnThreads && isShownNode("chat") && "composer",
    isOnThreads && isShownNode(PANEL) && "panel",
    isShownNode(TERMINAL_DRAWER) && "terminals",
  ].filter(Boolean);
}

export const areaBeside = (areas, current, direction) => {
  const at = areas.indexOf(current);
  return areas[at < 0 ? (direction > 0 ? 0 : areas.length - 1) : (at + direction + areas.length) % areas.length] ?? null;
};

export function focusArea(area, byKey = false) {
  give(area, byKey);
  run(`benni-code.focus-${area}`);
}
