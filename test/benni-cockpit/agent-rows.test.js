import { test } from "node:test";
import assert from "node:assert/strict";
import { markOf, rowTitle, rowDetail, progressOf, elapsedText, agoText, headerSummary, needsHookNotice, usesDenseRows } from "../../mods/benni-cockpit/agent-rows.js";

const agent = (fields = {}) => ({ address: "t1", status: "working", title: "", tab_name: "1", space_name: "eve", program: { key: "claude", name: "Claude Code" }, ...fields });

test("the status column shows the question mark over Herdr's blocked mark, else the agent's status", () => {
  assert.equal(markOf(agent({ status: "blocked" }), { ask: "Je garde l'ancien format ?" }), "question");
  assert.equal(markOf(agent({ status: "done" }), { ask: "Je garde l'ancien format ?" }), "question");
  assert.equal(markOf(agent({ status: "blocked" }), { ask: null }), "blocked");
  assert.equal(markOf(agent({ status: "working" }), undefined), "working");
  assert.equal(markOf(agent({ status: "idle" }), null), "idle");
  assert.equal(markOf(agent({ status: "done" }), null), "done");
});

test("the title is the contract's, else a named tab, else the cleaned terminal title, else the program, and says when it is a fallback", () => {
  assert.deepEqual(rowTitle(agent({ title: "✳ Refonte" }), { title: "Refonte du parseur" }, true), { text: "Refonte du parseur", fallback: false });
  assert.deepEqual(rowTitle(agent({ tab_name: "parseur", title: "✳ Refonte" }), { title: null }, true), { text: "parseur", fallback: true });
  assert.deepEqual(rowTitle(agent({ tab_name: "2", title: "✳ Refonte du lexer" }), null, false), { text: "Refonte du lexer", fallback: true });
  assert.deepEqual(rowTitle(agent({ title: "~/Code/eve" }), null, false), { text: "Claude Code", fallback: true });
  assert.deepEqual(rowTitle(agent({ title: "Claude Code" }), null, false), { text: "Claude Code", fallback: true });
  assert.deepEqual(rowTitle(agent({ title: "johan@mac" }), null, false), { text: "Claude Code", fallback: true });
});

test("line 2 says the question, else why Herdr says it is blocked, else the current step, else the report's first line, else where it runs", () => {
  const steps = { done: 4, total: 9, current: "Tests du parseur", currentIndex: 4 };
  const report = { lines: ["Parseur réécrit avec un lexer à part.", "Tests 4/9 verts."], truncated: false };
  const blocked = agent({ status: "blocked", report: { message: "Autoriser « git push » ?" } });
  assert.deepEqual(rowDetail(blocked, { ask: "Je garde l'ancien format ?\nOu je migre ?", steps, report }), { text: "Je garde l'ancien format ?", tone: "blocked" });
  assert.deepEqual(rowDetail(blocked, { ask: null, steps, report }), { text: "Autoriser « git push » ?", tone: "blocked" });
  assert.deepEqual(rowDetail(agent({ status: "blocked" }), { ask: null, steps, report }), { text: "5 · Tests du parseur", tone: "muted" });
  assert.deepEqual(rowDetail(agent(), { ask: null, steps: { ...steps, done: 9, current: null, currentIndex: null }, report }), { text: "Parseur réécrit avec un lexer à part.", tone: "dim" });
  assert.deepEqual(rowDetail(agent({ space_name: "eve", tab_name: "2" }), null), { text: "eve · 2", tone: "dim" });
});

test("progress reads 4/9, is complete at 9/9, and is absent without a checklist", () => {
  assert.deepEqual(progressOf({ steps: { done: 4, total: 9 } }), { text: "4/9", complete: false });
  assert.deepEqual(progressOf({ steps: { done: 9, total: 9 } }), { text: "9/9", complete: true });
  assert.equal(progressOf({ steps: { done: 0, total: 0 } }), null);
  assert.equal(progressOf({ steps: null }), null);
  assert.equal(progressOf(undefined), null);
});

test("elapsed times read like the sidebar's cards", () => {
  assert.equal(elapsedText(30 * 1000), "<1m");
  assert.equal(elapsedText(12 * 60000), "12m");
  assert.equal(elapsedText(2 * 3600000 + 5 * 60000), "2h");
  assert.equal(elapsedText(3 * 86400000), "3d");
});

test("block labels say how long ago in words", () => {
  assert.equal(agoText(20 * 1000), "à l'instant");
  assert.equal(agoText(3 * 60000), "il y a 3 min");
  assert.equal(agoText(64 * 60000), "il y a 1 h 04");
  assert.equal(agoText(26 * 3600000), "il y a 1 jour");
  assert.equal(agoText(3 * 86400000), "il y a 3 jours");
});

test("the header sentence puts who waits first, then who works and which machines are offline, and keeps only its first part under 340 px", () => {
  const rows = [
    { group: "waiting", status: "done" },
    { group: "waiting", status: "blocked" },
    { group: "rest", status: "working" },
    { group: "rest", status: "idle" },
  ];
  assert.deepEqual(headerSummary(rows, { offline: ["wsl"], width: 360 }), { lead: "2 t'attendent", urgent: true, tail: "1 au travail · wsl hors ligne" });
  assert.deepEqual(headerSummary(rows, { offline: ["wsl"], width: 320 }), { lead: "2 t'attendent", urgent: true, tail: null });
  assert.deepEqual(headerSummary([{ group: "rest", status: "working" }], { offline: [], width: 360 }), { lead: "Personne ne t'attend", urgent: false, tail: "1 au travail" });
  assert.deepEqual(headerSummary([], { offline: [], width: 360 }), { lead: "Aucun agent", urgent: false, tail: null });
});

test("the hook notice shows while Claude agents run and no Claude settings of this computer has the hook, until dismissed", () => {
  const claude = agent();
  const codex = agent({ program: { key: "codex", name: "Codex" }, app: "codex" });
  const none = { "": { dirs: [{ path: "/u/.claude/settings.json", installed: false }, { path: "/u/.claude-synovo/settings.json", installed: false }] } };
  const one = { "": { dirs: [{ path: "/u/.claude/settings.json", installed: true }, { path: "/u/.claude-synovo/settings.json", installed: false }] } };
  assert.equal(needsHookNotice([claude], none, false), true);
  assert.equal(needsHookNotice([claude], none, true), false);
  assert.equal(needsHookNotice([codex], none, false), false);
  assert.equal(needsHookNotice([claude], one, false), false);
  assert.equal(needsHookNotice([claude], undefined, false), false);
});

test("rows of the rest group turn dense only when normal rows would pass the list's height", () => {
  const rows = (waiting, rest) => [
    ...Array.from({ length: waiting }, () => ({ group: "waiting" })),
    { group: "focused" },
    ...Array.from({ length: rest }, () => ({ group: "rest" })),
  ];
  assert.equal(usesDenseRows(rows(2, 3), 359), false);
  assert.equal(usesDenseRows(rows(2, 9), 359), true);
  assert.equal(usesDenseRows(rows(2, 9), 1180), false);
  assert.equal(usesDenseRows(rows(2, 9), null), false);
});
