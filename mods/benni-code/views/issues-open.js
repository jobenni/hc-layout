// Opens one issue from any view, beside the thread shown or in the issues page, as pull-requests-open.js does for
// pull requests:  openIssue({ project, number, title, url, state })

import { run } from "herdr";
import { MOVED } from "../client-navigation.js";
import { openPage } from "./chat-panels.js";
import { openForgeItem } from "./side-open.js";

let asked = null;

/** What the list knows of an issue, from the little another view has. */
export function issueRowOf({ project, number, title = `Issue #${number}`, url = "", state = "open", repository = "", host = "github" }) {
  const now = new Date().toISOString();
  return { project, number, url, repository, host, title, state, stateName: state === "open" ? "Ouverte" : "Fermée", type: null, author: null, assignees: [], labels: [], comments: 0, createdAt: now, updatedAt: now, closedAt: null };
}

export function openIssue(issue) {
  if (!openForgeItem("issue", issue)) openIssuePage(issue);
}

export function openIssuePage(issue) {
  asked = issueRowOf(issue);
  openPage("issues");
  run(`benni-code.${MOVED}`);
}

export function takeAskedIssue() {
  const row = asked;
  asked = null;
  return row;
}
