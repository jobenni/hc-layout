// Opening « + Claude »: what to prefill goes first in shared("benni.cockpit.launchTarget"), which
// the dialog reads once (its props stay the same, so its localStorage is one store). gh-issues
// writes the same key and opens the same overlay.

import { setShared, openOverlay } from "herdr";

export const LAUNCH_TARGET_KEY = "benni.cockpit.launchTarget";
export const LAUNCH_DIALOG = { mod: "benni-cockpit", kind: "dialog", width: 600, height: 580, props: { role: "launch" } };

/** target: { taskId, machine } (Lancer on a task), { issue } (Issues), or null (a new task). */
export function openLaunchDialog(target) {
  setShared(LAUNCH_TARGET_KEY, target ?? null);
  openOverlay(LAUNCH_DIALOG);
}
