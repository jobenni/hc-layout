// What the conversation, the composer and the details card work out from texts and lists.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import "./views-host.js";

const model = await import("../../mods/benni-code/views/composer-model.js");
const { findMatches, currentMatch, stepMatch, folded } = await import("../../mods/benni-code/views/chat-find-model.js");
const { parseFileLink, sameRow, timelineRows, turnBeside } = await import("../../mods/benni-code/views/chat-timeline.js");
const { branchChoices, placedBlock, wantsDense } = await import("../../mods/benni-code/views/details-model.js");
const { markdownBlocks } = await import("../../mods/benni-code/ui/markdown-blocks.js");
const { languageOfFence } = await import("../../mods/benni-code/ui/code.js");
const { noteLeaving, setPlace, step } = await import("../../mods/benni-code/client-history.js");
after(() => setTimeout(() => process.exit(), 50).unref());

const said = (id, kind, text) => ({ id, kind, rev: 1, turn: "t", ...(kind === "user" ? { text, attachments: [] } : { markdown: text, streaming: false }) });

test("files cited in a message are found where they stand, addresses and lone words are not", () => {
  const text = "Compare @src/a.ts et @src/a.ts, puis @README.md. Écris à moi@exemple.com ou @claude";
  assert.deepEqual(model.mentionsIn(text).map(({ path, start, end }) => [path, text.slice(start, end)]), [["src/a.ts", "@src/a.ts"], ["src/a.ts", "@src/a.ts"], ["README.md", "@README.md"]]);
  assert.deepEqual(model.mentionsIn(text).map(({ start }) => start), [8, 21, 37]);
});

test("a paste too long for a message is taken out of it, wherever it was made", () => {
  const long = "x".repeat(40000);
  assert.deepEqual(model.bigPaste("avant après", `avant ${long}après`, 6 + long.length), { pasted: long, text: "avant après", cursor: 6 });
  assert.equal(model.bigPaste("a", "ab", 2), null);
});

test("a passage goes after the message between blank lines, a file on the same line", () => {
  assert.equal(model.quoted("un\n\ndeux\n"), "> un\n>\n> deux");
  assert.equal(model.withAddition("", "> un"), "> un\n\n");
  assert.equal(model.withAddition("Regarde \n", "> un"), "Regarde\n\n> un\n\n");
  assert.equal(model.withAddition("Regarde", "@src/a.ts "), "Regarde @src/a.ts ");
  assert.equal(model.withAddition("Regarde", ""), "Regarde");
});

test("the arrows walk through the messages sent and come back to the empty composer", () => {
  const sent = ["un", "deux", "trois"];
  const steps = [];
  let at = null;
  for (const direction of [-1, -1, -1, -1, 1, 1, 1]) { at = model.recallStep(sent, at, direction); steps.push(at); }
  assert.deepEqual(steps, [2, 1, 0, 0, 1, 2, null]);
  assert.equal(model.recallStep([], null, -1), null);
});

test("# opens the pull requests, not a Markdown title", () => {
  assert.deepEqual(model.triggerAt("voir #12", 8), { kind: "pull", query: "12", start: 5, end: 8 });
  assert.equal(model.triggerAt("# Titre", 7), null);
  assert.equal(model.triggerAt("a#12", 4), null);
});

test("effort goes one step among those the model has", () => {
  assert.deepEqual([model.effortBeside("low", ["low", "high"], 1), model.effortBeside("high", ["low", "high"], 1), model.effortBeside("high", ["low", "high"], -1)], ["high", null, "low"]);
});

test("the composer's foot drops the labels before the figures, so the send button always fits", () => {
  const room = (width, hasStash = false, hasLimit = false) => model.footerRoom({ width, hasStash, hasLimit, hasContext: true });
  assert.deepEqual([room(736), room(617, true, true), room(380)], [{ roomy: true, showsFigures: true }, { roomy: false, showsFigures: true }, { roomy: false, showsFigures: false }]);
});

test("a search ignores accents and case and gives offsets in the source", () => {
  const rows = timelineRows([said("u", "user", "L'été, ÉTÉ"), { id: "k", kind: "thinking", text: "été", streaming: false }, said("a", "assistant", "Un **été** chaud")]);
  const matches = findMatches(rows, "ete");
  assert.deepEqual(matches.map(({ key, start, end }) => [key, start, end]), [["u", 2, 5], ["u", 7, 10], ["a", 5, 8]]);
  assert.equal(folded("Élève ÇA").length, "Élève ÇA".length);
  assert.deepEqual(findMatches(rows, "  "), []);
  assert.equal(currentMatch(matches, matches[1]), 1);
  assert.equal(currentMatch(matches, null), 2, "the search starts from the end");
  assert.deepEqual([stepMatch(2, 3, 1), stepMatch(0, 3, -1), stepMatch(-1, 0, 1)], [0, 2, -1]);
});

test("blocks of a message know where they begin in it", () => {
  const source = "Avant\n\n```ts\nconst été = 1;\n```\n\n  Après\nfin";
  for (const block of markdownBlocks(source)) {
    const own = block.kind === "code" ? block.code : block.markdown;
    assert.equal(source.slice(block.start, block.start + own.length), own);
  }
  assert.deepEqual(["ts", "typescript", "shell", "rs", "Python", "texte!", ""].map(languageOfFence), ["typescript", "typescript", "bash", "rust", "python", null, null]);
});

test("the end of a turn carries its last answer, and only the very first message cannot be taken back", () => {
  const end = { id: "e", kind: "turnEnd", rev: 1, turn: "t", files: [], durationMs: 1, costUsd: 0 };
  const items = [said("u1", "user", "un"), said("a1", "assistant", "début"), said("a2", "assistant", "fin"), end, said("u2", "user", "deux")];
  const rows = timelineRows(items);
  assert.equal(rows.find((row) => row.key === "e").answer.id, "a2");
  assert.deepEqual(rows.filter((row) => row.item?.kind === "user").map((row) => row.isFirst), [true, false]);
  assert.equal(timelineRows(items, { hasOlder: true })[0].isFirst, false);
  assert.ok(sameRow(rows[3], timelineRows([...items])[3]));
  assert.ok(!sameRow(rows[3], timelineRows(items.map((item) => (item.id === "a2" ? { ...item } : item)))[3]));
  assert.deepEqual([turnBeside(rows, null, -1), turnBeside(rows, "u2", -1), turnBeside(rows, "u1", -1), turnBeside(rows, "u2", 1)], ["u2", "u1", null, null]);
});

test("a link to a file gives its path and its line", () => {
  assert.deepEqual(["src/a.ts:12:3", "file:///x/b%20c.ts#L7-L9", "src/a.ts", "notes/2026:bilan.md"].map(parseFileLink), [{ path: "src/a.ts", line: 12 }, { path: "/x/b c.ts", line: 7 }, { path: "src/a.ts", line: null }, { path: "notes/2026:bilan.md", line: null }]);
});

test("branches: the current one first, a remote one only when it is not here, and a free name can be created", () => {
  const branches = [{ name: "feat/a", worktree: "/w", current: false, remote: false }, { name: "main", worktree: "/m", current: true, remote: false }, { name: "origin/main", worktree: null, current: false, remote: true }, { name: "origin/feat/b", worktree: null, current: false, remote: true }];
  assert.deepEqual(branchChoices(branches, "").map(({ name, takenBy }) => [name, takenBy]), [["main", null], ["feat/a", "/w"], ["origin/feat/b", null]]);
  assert.deepEqual(branchChoices(branches, "feat").at(-1), { name: "feat", current: false, remote: false, isNew: true, takenBy: null });
  assert.ok(!branchChoices(branches, "main").some(({ isNew }) => isNew));
  assert.ok(!branchChoices(branches, "a b").some(({ isNew }) => isNew));
});

test("a block lands where it was dropped, and the card stays dense until a roomy one fits", () => {
  const order = placedBlock({ order: [] }, "usage", "branch", "above");
  assert.equal(order[order.indexOf("branch") - 1], "usage");
  assert.equal(placedBlock({ order: [] }, "usage", "branch", "below")[order.indexOf("branch")], "usage");
  assert.deepEqual([wantsDense({ dense: false, content: 700, tallest: 600 }), wantsDense({ dense: true, content: 560, tallest: 600 }), wantsDense({ dense: true, content: 400, tallest: 600 })], [true, true, false]);
});

test("going back and forward crosses threads and pages, and a new move forgets what was ahead", () => {
  const go = (place, page = "threads") => { noteLeaving(page); setPlace(place); };
  setPlace({ kind: "thread", id: "a" });
  go({ kind: "thread", id: "b" });
  noteLeaving("threads");
  assert.deepEqual(step(-1, "usage"), { page: "threads", place: { kind: "thread", id: "b" } });
  assert.deepEqual(step(-1, "threads"), { page: "threads", place: { kind: "thread", id: "a" } });
  assert.equal(step(-1, "threads"), null);
  assert.equal(step(1, "threads").place.id, "b");
  go({ kind: "thread", id: "c" });
  assert.equal(step(1, "threads"), null);
});
