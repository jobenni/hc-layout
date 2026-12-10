import { test } from "node:test";
import assert from "node:assert/strict";
import { readAsk, readBinding, readChecklist, readReport, readTitle } from "../../mods/benni-cockpit/contract.js";

test("a checklist of 9 items with 4 checked reads 4/9 with step 5 current", () => {
  const text = [
    "- [x] Lire le format actuel",
    "- [x] Écrire le lexer",
    "- [x] Brancher le parseur",
    "- [x] Tests du lexer",
    "- [ ] Tests du parseur",
    "- [ ] Migration v1 vers v2",
    "- [ ] Documentation",
    "- [ ] Relecture",
    "- [ ] Commit",
  ].join("\n");
  const checklist = readChecklist(text);
  assert.equal(checklist.done, 4);
  assert.equal(checklist.total, 9);
  assert.equal(checklist.current, "Tests du parseur");
  assert.equal(checklist.currentIndex, 4);
  assert.deepEqual(checklist.items[0], { text: "Lire le format actuel", done: true });
  assert.deepEqual(checklist.items[4], { text: "Tests du parseur", done: false });
});

test("a checklist counts [X] as done and ignores lines that are not items", () => {
  const checklist = readChecklist("# Plan\n- [X] Lire\nNote libre\n* [ ] puce étoile\n- [ ] Écrire\n- []\n");
  assert.equal(checklist.done, 1);
  assert.equal(checklist.total, 2);
  assert.equal(checklist.current, "Écrire");
});

test("a checklist with every item checked has no current step", () => {
  const checklist = readChecklist("- [x] Lire\n- [x] Écrire\n");
  assert.equal(checklist.done, 2);
  assert.equal(checklist.total, 2);
  assert.equal(checklist.current, null);
  assert.equal(checklist.currentIndex, null);
});

test("a title over 70 characters is cut to 69 plus an ellipsis", () => {
  const long = "Refonte du parseur de contrat avec un lexer séparé et des tests complets ici";
  const title = readTitle(long);
  assert.equal(title.length, 70);
  assert.equal(title, "Refonte du parseur de contrat avec un lexer séparé et des tests compl…");
});

test("a title drops its leading # and an empty file gives no title", () => {
  assert.equal(readTitle("## Export CSV des tâches\n"), "Export CSV des tâches");
  assert.equal(readTitle(""), null);
  assert.equal(readTitle("  \n\n"), null);
  assert.equal(readTitle("#"), null);
});

test("a report keeps its first 5 lines and says it was cut", () => {
  const report = readReport("Un\nDeux\n\nTrois\nQuatre\nCinq\nSix\n");
  assert.deepEqual(report.lines, ["Un", "Deux", "Trois", "Quatre", "Cinq"]);
  assert.equal(report.truncated, true);
});

test("a report of 5 lines or fewer is whole", () => {
  assert.deepEqual(readReport("Parseur réécrit.\nTests 4/9 verts.\n"), {
    lines: ["Parseur réécrit.", "Tests 4/9 verts."],
    truncated: false,
  });
  assert.deepEqual(readReport(""), { lines: [], truncated: false });
});

test("an empty ask file is no question", () => {
  assert.equal(readAsk(""), null);
  assert.equal(readAsk(" \n\n"), null);
  assert.equal(readAsk("\nJe garde l'ancien format ?\n"), "Je garde l'ancien format ?");
});

test("a binding file gives the session the hook saw", () => {
  const text = JSON.stringify({
    sessionId: "c3debd8a-59fb-459c-a2a4-e3e2390948cc",
    source: "clear",
    cwd: "/Users/johan/Code/hc-layout",
    at: "2026-12-10T14:09:31Z",
  });
  assert.deepEqual(readBinding(text), {
    sessionId: "c3debd8a-59fb-459c-a2a4-e3e2390948cc",
    source: "clear",
    cwd: "/Users/johan/Code/hc-layout",
    at: "2026-12-10T14:09:31Z",
  });
});

test("a binding with invalid JSON, no session or an unsafe session reads as none", () => {
  assert.equal(readBinding("{not json"), null);
  assert.equal(readBinding(""), null);
  assert.equal(readBinding("[]"), null);
  assert.equal(readBinding(JSON.stringify({ source: "startup" })), null);
  assert.equal(readBinding(JSON.stringify({ sessionId: "../../etc/passwd" })), null);
});
