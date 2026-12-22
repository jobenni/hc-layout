// What the window shows (a thread, a new thread), shared by every copy of this mod: Herdr runs a mod's
// modules once for all its copies. Each copy keeps the last place in its own localStorage for the next start.
//
// A copy hears of a move through the mod's own command, which main.js hands to its screen's moved(cx). Nothing
// else crosses from one copy to another: a task or timer started from another copy's click, or after a promise
// two copies share, belongs to that other copy.
//
//   goTo({ kind: "new", project, draft?, attachments? })   opens a new thread with its message already written
//   addToComposer(text, attachments?)                      adds text to the message being written, wherever that is

import { run } from "herdr";
import { noteLeaving, placeNow, setPlace, step } from "./client-history.js";
import { showPage, shownPage, THREADS } from "./views/chat-panels.js";

const PLACE_KEY = "place";
/** The command every shown copy gets from nextCommand() when the place changes. */
export const MOVED = "moved";
/** The same when something the copies share changed: a draft, the last action that can be undone. */
export const CHANGED = "changed";
/** Text waits for the composer. */
export const ADDED = "added";

/** @typedef {{ kind: "thread", id: string } | { kind: "new", project: string | null, workspace?: "checkout" | "worktree", folder?: string, free?: boolean, pull?: { number: number, title: string } } | { kind: "none" }} Place */

/** What waits for the composer: a whole draft for the place just opened, and additions to whatever is there. */
const waiting = { draft: null, additions: [] };
/** The threads the sidebar lists, in its order: what next, previous and « the third one » mean. */
let listed = [];

/** @returns {Place} */
export function currentPlace() {
  if (placeNow() === null) setPlace(JSON.parse(localStorage.getItem(PLACE_KEY) || "null") ?? { kind: "none" });
  return placeNow();
}

/** @param {Place & { draft?: string, attachments?: string[] }} place */
export function goTo({ draft = "", attachments = [], ...place }) {
  currentPlace();
  noteLeaving(shownPage());
  setPlace(place);
  if (draft || attachments.length > 0) waiting.draft = { text: draft, attachments };
  showPage(THREADS);
  run(`benni-code.${MOVED}`);
}

/** One step back (-1) or forward (1) among the threads and pages seen. */
export function travel(direction) {
  const stop = step(direction, shownPage());
  if (!stop) return;
  showPage(stop.page);
  run(`benni-code.${MOVED}`);
}

export const openThread = (id) => goTo({ kind: "thread", id });
export const openNewThread = (project = null, message = {}) => goTo({ kind: "new", project, ...message });
export function shownThread() {
  const place = currentPlace();
  return place.kind === "thread" ? place.id : null;
}

export function takeDraft() {
  const { draft } = waiting;
  waiting.draft = null;
  return draft;
}

export function addToComposer(text, attachments = []) {
  waiting.additions.push({ text, attachments });
  run(`benni-code.${ADDED}`);
}

export const takeAdditions = () => waiting.additions.splice(0);

/** Puts `text` in the composer in place of what is there, which is put aside. */
export function writeInComposer(text, attachments = []) {
  waiting.draft = { text, attachments };
  run(`benni-code.${ADDED}`);
}

export const setListedThreads = (ids) => { listed = ids; };
export const listedThreads = () => listed;

/** The thread being dragged in the sidebar: the conversation cites it when it is dropped there. */
let carried = null;
export const carryThread = (thread) => { carried = thread; };
export const carriedThread = () => carried;

export const tellCopies = () => run(`benni-code.${CHANGED}`);
export const keepPlace = () => localStorage.setItem(PLACE_KEY, JSON.stringify(currentPlace()));
