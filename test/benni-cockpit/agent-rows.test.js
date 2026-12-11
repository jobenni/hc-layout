import { test } from "node:test";
import assert from "node:assert/strict";
import { rowTitle, rowDetail, elapsedText, agoText, headerSummary, usesDenseRows } from "../../mods/benni-cockpit/agent-rows.js";

const agent = (fields = {}) => ({ address: "t1", status: "working", title: "", tab_name: "1", space_name: "eve", program: { key: "claude", name: "Claude Code" }, ...fields });

test("the title is the session's name, else a named tab, else the cleaned terminal title, else the program", () => {
  assert.equal(rowTitle(agent({ tab_name: "parseur", title: "✳ Refonte" }), true, "Refonte du parseur"), "Refonte du parseur");
  assert.equal(rowTitle(agent({ tab_name: "parseur", title: "✳ Refonte" }), true), "parseur");
  assert.equal(rowTitle(agent({ tab_name: "2", title: "✳ Refonte du lexer" }), false), "Refonte du lexer");
  assert.equal(rowTitle(agent({ title: "~/Code/eve" }), false), "Claude Code");
  assert.equal(rowTitle(agent({ title: "Claude Code" }), false), "Claude Code");
  assert.equal(rowTitle(agent({ title: "johan@mac" }), false), "Claude Code");
});

test("line 2 says why Herdr says it is blocked, else where it runs", () => {
  const blocked = agent({ status: "blocked", report: { message: "Autoriser « git push » ?" } });
  assert.deepEqual(rowDetail(blocked), { text: "Autoriser « git push » ?", blocked: true });
  assert.deepEqual(rowDetail(agent({ status: "blocked", space_name: "eve", tab_name: "2" })), { text: "eve · 2", blocked: false });
  assert.deepEqual(rowDetail(agent({ space_name: "eve", tab_name: "2" })), { text: "eve · 2", blocked: false });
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
