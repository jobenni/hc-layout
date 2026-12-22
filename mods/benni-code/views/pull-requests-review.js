// A review being written: line comments and a summary, kept until it is sent. No host call here: `store` is
// localStorage. Also which files of the diff were read, and whether they changed since.

/** @typedef {import("../engine/protocol/forge.d.ts").DraftReviewComment & { id: string }} DraftComment */

const REVIEW_KEY = "review:";
const VIEWED_KEY = "viewed:";

export class ReviewDraft {
  constructor(store, url) {
    this.store = store;
    this.key = REVIEW_KEY + url;
    const kept = JSON.parse(store.getItem(this.key) ?? "null") ?? {};
    /** @type {DraftComment[]} */
    this.comments = kept.comments ?? [];
    this.body = kept.body ?? "";
  }

  get started() { return this.comments.length > 0 || this.body.trim() !== ""; }

  keep() {
    if (this.started) this.store.setItem(this.key, JSON.stringify({ comments: this.comments, body: this.body }));
    else this.store.removeItem(this.key);
  }

  write(body) {
    this.body = body;
    this.keep();
  }

  /** `comment`: { id, path, line, startLine?, side, body }; the same id again replaces it, an empty text removes it. */
  put(comment) {
    const others = this.comments.filter(({ id }) => id !== comment.id);
    this.comments = comment.body.trim() ? [...others, { ...comment, body: comment.body.trim() }] : others;
    this.keep();
  }

  remove(id) {
    this.comments = this.comments.filter((one) => one.id !== id);
    this.keep();
  }

  clear() {
    this.comments = [];
    this.body = "";
    this.keep();
  }

  /** The params forge.pull.review takes beside the pull request's own. */
  request(verdict, expectedHead) {
    return { verdict, expectedHead, body: this.body.trim(), comments: this.comments.map(({ id: _id, ...comment }) => comment) };
  }

  /** Why that verdict cannot go as it is, or null. */
  refusal(verdict) {
    return ["comment", "request-changes"].includes(verdict) && !this.started ? "Écris un résumé ou commente une ligne d'abord." : null;
  }
}

/** Where a comment on lines `from` to `to` goes: { line, startLine?, side }. */
export function lineRange(from, to) {
  if (!from || from.side !== to.side || from.line === to.line) return to;
  return { side: to.side, line: Math.max(from.line, to.line), startLine: Math.min(from.line, to.line) };
}

const fingerprint = (text) => String([...text].reduce((hash, letter) => (hash * 31 + letter.codePointAt(0)) >>> 0, text.length));

export class ViewedFiles {
  constructor(store, url) {
    this.store = store;
    this.key = VIEWED_KEY + url;
    this.marks = JSON.parse(store.getItem(this.key) ?? "{}");
  }

  /** "viewed", "changed" when its diff is no longer the one that was read, or null. */
  stateOf({ path, patch }) {
    const mark = this.marks[path];
    if (mark === undefined) return null;
    return mark === fingerprint(patch ?? "") ? "viewed" : "changed";
  }

  flip(file) {
    if (this.stateOf(file) === "viewed") delete this.marks[file.path];
    else this.marks[file.path] = fingerprint(file.patch ?? "");
    if (Object.keys(this.marks).length > 0) this.store.setItem(this.key, JSON.stringify(this.marks));
    else this.store.removeItem(this.key);
  }
}

/** The same two questions as ViewedFiles, answered by the forge. `keep(path, viewed)` tells it, and may fail. */
export class ForgeViewedFiles {
  constructor(files, keep) {
    this.keep = keep;
    this.states = new Map(files.map(({ path, viewed, changedSince }) => [path, viewed ? "viewed" : changedSince ? "changed" : null]));
  }

  stateOf({ path }) { return this.states.get(path) ?? null; }

  /** Marked at once. Gives a promise, kept once the forge has it; refused, the mark goes back as it was. */
  async flip({ path }) {
    const before = this.stateOf({ path });
    const viewed = before !== "viewed";
    this.states.set(path, viewed ? "viewed" : null);
    try {
      await this.keep(path, viewed);
    } catch (error) {
      this.states.set(path, before);
      throw error;
    }
  }
}
