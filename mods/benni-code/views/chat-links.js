// The pull requests and issues of our projects that a message links to, with what is known of each.

import { forgeTarget } from "./side-links-model.js";

const LINKS_MAX = 6;

/** Each once, in the order they are written: what side-links-model.js says of them. */
export function forgeLinksIn(text, projects) {
  const urls = [...text.matchAll(/https:\/\/[^\s<>()[\]"'`|]+/g)].map(([url]) => url.replace(/[.,;:!?*_]+$/, ""));
  const found = urls.flatMap((url) => forgeTarget(url, projects) ?? []);
  return [...new Map(found.map((one) => [`${one.kind} ${one.project} ${one.number}`, one])).values()].slice(0, LINKS_MAX);
}

/** What a thread already says of a pull request, so that nothing is asked for it. */
export function knownPull({ kind, project, number }, threads) {
  if (kind !== "pull") return null;
  for (const thread of threads) {
    if (thread.project === project && thread.pullRequest?.number === number) return thread.pullRequest;
    const linked = thread.linkedPullRequests.find((one) => one.project === project && one.number === number);
    if (linked) return linked;
  }
  return null;
}

/** Titles and states of the links shown, asked once each and kept as long as the conversation's copy lives. */
export class LinkTitles {
  constructor(engine) {
    this.engine = engine;
    this.read = new Map();
  }

  known(link) { return knownPull(link, this.engine.shell?.threads ?? []); }

  /** { title, state, checks }, or null while it is read and when it cannot be. */
  get(link) { return this.known(link) ?? this.read.get(link.url) ?? null; }

  /** Asks for the links not known yet; `then(cx)` each time one answers. */
  want(links, then, cx) {
    for (const link of links) {
      if (this.read.has(link.url) || this.known(link)) continue;
      this.read.set(link.url, null);
      cx.spawn(async (cx) => {
        const item = await this.engine.rpc(link.kind === "pull" ? "forge.pull" : "forge.issue", { project: link.project, number: link.number }).catch(() => null);
        if (!item) return;
        this.read.set(link.url, { title: item.title, state: item.state, checks: item.checks ?? "none" });
        then(cx);
      });
    }
  }
}
