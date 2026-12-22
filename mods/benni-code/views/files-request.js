// « Show this file in the panel », from any view: openFileInPanel({ path, line }). `path` is absolute or relative to
// the thread's folder. The Files view takes the request when it is told of it, or when it starts.

import { run } from "herdr";
import { openPanelView } from "./chat-panels.js";

export const FILE_ASKED = "file-asked";

/** @type {{ path: string, line: number | null } | null} */
let asked = null;

export function openFileInPanel({ path, line = null }) {
  asked = { path, line };
  openPanelView("files");
  run(`benni-code.${FILE_ASKED}`);
}

export function takeAskedFile() {
  const request = asked;
  asked = null;
  return request;
}
