// Opens one pull request from any view:
//   openPullRequest({ project, number, title, url, state, repository, host })
// Only project and number are needed to read it; the rest shows while it loads. It goes beside the thread shown when
// the person wants it there (side-open.js), else to the pull requests page.
//
// The modules are shared by the copies of this mod, so what is asked waits here; the page takes it when it shows.

import { run } from "herdr";
import { MOVED } from "../client-navigation.js";
import { openPage } from "./chat-panels.js";
import { openForgeItem } from "./side-open.js";

let asked = null;

/** What the list knows of a pull request, from the little another view has. */
export function pullRowOf({ project, number, title = `Pull request #${number}`, url = "", state = "open", repository = "", host = "github" }) {
  const now = new Date().toISOString();
  return {
    project, number, title, url, state, repository, host, author: null, headBranch: "", baseBranch: "", mergeable: "unknown", checks: null, review: null, added: null, removed: null, files: null, comments: null,
    labels: [], mine: false, reviewRequested: false, stack: null, createdAt: now, updatedAt: now,
  };
}

export function openPullRequest(pull) {
  if (!openForgeItem("pull", pull)) openPullRequestPage(pull);
}

export function openPullRequestPage(pull) {
  asked = pullRowOf(pull);
  openPage("pull-requests");
  run(`benni-code.${MOVED}`);
}

export function takeAskedPullRequest() {
  const row = asked;
  asked = null;
  return row;
}
