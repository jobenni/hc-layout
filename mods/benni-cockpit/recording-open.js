// Opening the recording surfaces and asking the worker for a step: the meeting picker (role
// "record") and the fiche review window (role "fiche") are overlays any copy can open; a step is a
// "record-…" request in shared("benni.cockpit.requests"), then the command that makes the worker
// take it. Under `herdr-app check` nothing is sent.

import { openOverlay, setShared, shared, run, settings, layout, checking } from "herdr";
import { addRequest } from "./task-operations.js";
import { randomUuid } from "./launch-plan.js";
import { REQUESTS_KEY } from "./launcher.js";
import { findNode } from "./open-state.js";

export const RECORD_PICKER = { width: 340, height: 420 };
const POINTER_GAP = 14;
const WINDOW_MARGIN = 8;

/** Leaves a "record-…" request for the worker and wakes it; returns the request id. */
export function sendRecordingRequest(kind, fields = {}) {
  const request = { id: randomUuid(), kind, ...fields };
  if (checking()) return request.id;
  setShared(REQUESTS_KEY, addRequest(shared(REQUESTS_KEY), request, Date.now()));
  run("benni-cockpit.record-now");
  return request.id;
}

/**
 * The meeting picker: under the pointer, its right edge near it, when opened from the mic button
 * (`pointer`: the press's window position); centered as a dialog from the palette.
 */
export function openRecordPicker(pointer) {
  if (checking()) return;
  const spec = { mod: "benni-cockpit", props: { role: "record" }, ...RECORD_PICKER };
  if (!pointer) {
    openOverlay({ ...spec, kind: "dialog" });
    return;
  }
  const zoom = Number(settings().zoom) || 1;
  const x = Math.max(WINDOW_MARGIN * zoom, pointer.x - (RECORD_PICKER.width - POINTER_GAP) * zoom);
  openOverlay({ ...spec, kind: "popup", at: { x: Math.round(x), y: Math.round(pointer.y + POINTER_GAP * zoom) } });
}

/** The work column (tab bar and body) in window pixels, as benni-routines' screen covers it. */
function workColumnBounds() {
  const zoom = Number(settings().zoom) || 1;
  const sidebar = findNode(layout(), "sidebar");
  const left = (sidebar && !sidebar.hidden ? sidebar.size?.px ?? 268 : 0) * zoom;
  const viewport = globalThis.window.viewport_size();
  return { x: left, width: viewport.width - left, height: viewport.height, zoom };
}

/** The review window of chain `chainId`'s fiche, over the whole work column. */
export function openFicheWindow(chainId) {
  if (checking() || !chainId) return;
  const area = workColumnBounds();
  openOverlay({
    mod: "benni-cockpit",
    kind: "window",
    frame: "none",
    key: "benni-cockpit-fiche",
    props: { role: "fiche", chainId },
    at: { x: Math.round(area.x), y: 0 },
    width: Math.round(area.width / area.zoom),
    height: Math.round(area.height / area.zoom),
  });
}
