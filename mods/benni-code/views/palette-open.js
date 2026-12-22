// Opens the palette above the window, or closes it when the same key is pressed again.

import { closeOverlay, openOverlay, run } from "herdr";

/** The overlay on screen, shared by every copy of the mod. */
const shown = { id: null, mode: null };

/** `mode`: "all", "actions", "projects" (where a new thread starts), "files" or "content" (of the thread's folder). */
export function openPalette(engine, mode) {
  const wasShown = shown.id !== null && shown.mode === mode;
  if (shown.id !== null) closeOverlay(shown.id);
  shown.id = null;
  if (wasShown) return;
  // A menu left open would show over the palette.
  run("benni-code.close-menus");
  shown.mode = mode;
  shown.id = openOverlay({ mod: "benni-code", props: { role: "palette", mode, ...(engine.isTrial ? { engine: engine.folder } : {}) }, kind: "dialog", frame: "none", width: 640, height: 460 });
}

export function paletteClosed() {
  shown.id = null;
}
