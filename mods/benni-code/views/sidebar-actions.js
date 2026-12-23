// What the person does to threads, one or several at once, and the way back. The last action is this module's, which
// every copy of the mod shares: it can be undone from the sidebar, the conversation or the palette.

import { InputState } from "gpui-base";
import { notify } from "herdr";
import { goTo, listedThreads, openNewThread, openThread, shownThread, tellCopies } from "../client-navigation.js";
import { plural } from "../ui/format.js";
import { preference } from "./settings-preferences.js";
import { noteSideChat } from "./sidebar-choices.js";
import { actAsWindow, askFirst } from "./sidebar-confirm.js";
import { inverseChange } from "./sidebar-model.js";
import { openSideThread } from "./side-open.js";

/** How long the sidebar offers to undo. The command works until another action takes its place. */
export const UNDO_SHOWN_MS = 5000;

/** @type {{ text: string, at: number, steps: { id: string, change: object }[] } | null} */
let lastAction = null;

const UNDOABLE = [
  { is: (change) => change.archived, one: "Archivé", many: "archivés" },
  { is: (change) => change.settled, one: "Classé", many: "classés" },
  { is: (change) => change.snoozedUntil, one: "En veille", many: "en veille" },
  { is: (change) => change.pinned === false, one: "Désépinglé", many: "désépinglés" },
];

export const undoOffer = (now) => (lastAction && now - lastAction.at < UNDO_SHOWN_MS ? lastAction : null);

async function markAll(engine, steps) {
  await Promise.all(steps.map(({ id, change }) => engine.rpc("thread.mark", { id, ...change })));
}

/** Runs `work(cx)`; a failure shows as a notification. */
function attempt(cx, work) {
  cx.spawn(async (cx) => {
    try {
      await work(cx);
    } catch (error) {
      notify({ title: "L'action n'a pas abouti", body: error.message, level: "error" });
    }
    cx.notify();
  });
}

/** What the person wants to be asked about first, each by its own setting. */
const ASKED_FIRST = [
  { is: (change) => change.archived === true, preference: "confirmArchive", verb: "Archiver", detail: "La liste ne le montre plus ; les archives des réglages le gardent." },
  { is: (change) => change.pinned === false, preference: "confirmUnpin", verb: "Désépingler", detail: "Il retourne parmi les autres threads." },
];

/** `change` is what thread.mark takes, or a function of the thread that gives it. */
export function markThreads(engine, cx, threads, change, { isConfirmed = false } = {}) {
  const changeOf = typeof change === "function" ? change : () => change;
  const steps = threads.map((thread) => ({ thread, id: thread.id, change: changeOf(thread) }));
  const question = isConfirmed ? null : ASKED_FIRST.find(({ is, preference: name }) => preference(name) && steps.some((step) => is(step.change)));
  if (question) return askFirst({ question: `${question.verb} ${howMany(threads)} ?`, detail: question.detail, verb: question.verb, act: (engine, cx) => markThreads(engine, cx, threads, change, { isConfirmed: true }) });
  const kind = UNDOABLE.find(({ is }) => is(steps[0]?.change ?? {}));
  attempt(cx, async () => {
    await markAll(engine, steps);
    if (!kind) return;
    lastAction = { text: threads.length === 1 ? kind.one : `${threads.length} ${kind.many}`, at: Date.now(), steps: steps.map((step) => ({ id: step.id, change: inverseChange(step.thread, step.change) })) };
    tellCopies();
  });
}

/** A field that holds the thread's title and takes the keyboard. `done(title, cx)` runs once: null when it stays the same. */
export function titleField(thread, done, cx) {
  const input = InputState.new({ value: thread.title });
  let isDone = false;
  const finish = (cx) => {
    if (isDone) return;
    isDone = true;
    const title = input.value().trim();
    done(title && title !== thread.title ? title : null, cx);
    cx.notify();
  };
  input.on("submit", (_event, cx) => finish(cx));
  input.on("blur", (_event, cx) => finish(cx));
  cx.timer.after(30, () => input.focus());
  return input;
}

/** Claude reads the conversation again and names it; the old title is one undo away. */
export function regenerateTitle(engine, cx, thread) {
  attempt(cx, async () => {
    const { title } = await engine.rpc("thread.regenerateTitle", { id: thread.id });
    lastAction = { text: `« ${title} »`, at: Date.now(), steps: [{ id: thread.id, change: { title: thread.title } }] };
    tellCopies();
  });
}

export function undoLastAction(engine, cx) {
  const action = lastAction;
  if (!action) return notify({ title: "Rien à annuler", level: "info", timeout: 1800 });
  lastAction = null;
  tellCopies();
  attempt(cx, () => markAll(engine, action.steps));
}

/** For good, in this app: Claude's transcript and the worktree stay on disk. A deleted row ends its own tasks, so the window deletes. */
export function deleteThreads(threads) {
  actAsWindow((engine, cx) => attempt(cx, async () => {
    for (const { id } of threads) await engine.rpc("thread.delete", { id });
    notify({ title: threads.length === 1 ? "Thread supprimé" : `${threads.length} threads supprimés`, body: "La transcription de Claude reste sur le disque.", level: "success", timeout: 2500 });
    if (!threads.some(({ id }) => id === shownThread())) return;
    const next = listedThreads().find((id) => !threads.some((thread) => thread.id === id));
    if (next) openThread(next);
    else openNewThread();
  }));
}

export function forkThread(engine, cx, id, at = undefined) {
  attempt(cx, async () => { const fork = await engine.rpc("thread.fork", { id, ...(at ? { at } : {}) }); openThread(fork.id); });
}

/** A copy to ask something beside the thread: same context, out of the list. It opens in the panel; with a `draft`, in the middle, where its composer is. */
export function openSideChat(engine, cx, id, { question = "", draft = "" } = {}) {
  attempt(cx, async () => {
    const side = await engine.rpc("thread.fork", { id, ...(question ? { text: question } : {}) });
    noteSideChat(side.id, engine.shell?.threads ?? []);
    if (draft) goTo({ kind: "thread", id: side.id, draft });
    else openSideThread({ id: side.id, title: "Discussion annexe" });
  });
}

export function copyText(cx, text, what) {
  cx.write_to_clipboard(text);
  notify({ title: `${what} copié`, level: "success", timeout: 1800 });
}

/** The thread's summary for a message or a ticket: its title and what finds it again. */
export const referenceOf = (thread) => `${thread.title} (${thread.id})`;

export const newThreadBeside = (thread) => goTo({ kind: "new", project: thread.project });
export const howMany = (threads) => (threads.length === 1 ? `« ${threads[0].title} »` : plural(threads.length, "thread"));
