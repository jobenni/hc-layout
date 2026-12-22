// Follows a link someone wrote: followLink(url, cx). A pull request or an issue of a known project opens in the app
// unless the person prefers the browser; the rest of the web opens in the browser, and nothing else opens at all.

import { latestShell } from "../client.js";
import { openWeb } from "../ui/markdown.js";
import { openIssue } from "./issues-open.js";
import { openPullRequest } from "./pull-requests-open.js";
import { preference } from "./settings-preferences.js";
import { forgeTarget } from "./side-links-model.js";

export function followLink(url, cx) {
  const target = preference("forgeLinksInApp") ? forgeTarget(url, latestShell()?.projects ?? []) : null;
  if (target === null) openWeb(url, cx);
  else if (target.kind === "pull") openPullRequest(target);
  else openIssue(target);
}
