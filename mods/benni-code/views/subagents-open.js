// Opens one sub-agent's conversation in the panel, from any view. The panel's copy hears it through the command.

import { run } from "herdr";
import { openPanelView } from "./chat-panels.js";

let asked = null;
/** The command every copy gets; the panel then takes what was asked. */
export const SUBAGENT_ASKED = "subagent-asked";

export function openSubagent(id) {
  asked = id;
  openPanelView("subagents");
  run(`benni-code.${SUBAGENT_ASKED}`);
}

export function takeAskedSubagent() {
  const id = asked;
  asked = null;
  return id;
}
