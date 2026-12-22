import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_GROUP, groupIn, isBusy, isSameGroup, layoutWith, leftBehind, presentGroup, selectedText, shellCommand, withTerminal } from "../../mods/benni-code/views/terminals-model.js";
import { maximizedLayout, restoredLayout } from "../../mods/benni-code/views/diff-layout.js";

const terminal = (address, more = {}) => ({ address, startedHere: true, startedAt: `2026-12-22T10:0${address.slice(1)}:00Z`, program: "fish", script: null, state: { kind: "running" }, ...more });
const block = (id) => ({ id, type: "block", content: { mod: "benni-code", props: { role: id } } });
const LAYOUT = { id: "root", type: "row", children: [block("chat"), { id: "panel-body", type: "stack", active: "terminals", children: [block("diff"), block("terminals")] }] };

test("the layout takes the group under the view, then gives it back", () => {
  const one = { shown: ["t7"], direction: "row" };
  const placed = layoutWith(LAYOUT, one, 92);
  const node = placed.children[1].children[1];
  assert.deepEqual(node.children.map(({ id, size, content }) => [id, size?.px ?? null, content]), [["terminals-head", 92, { mod: "benni-code", props: { role: "terminals" } }], ["terminals-live", null, { terminal: "t7" }]]);
  assert.deepEqual(groupIn(placed), one);
  assert.deepEqual(placed.children[1].children[0], block("diff"), "the rest of the layout stays");
  const two = { shown: ["t7", "t8"], direction: "column" };
  assert.deepEqual(groupIn(layoutWith(placed, two, 92)), two);
  const empty = layoutWith(placed, EMPTY_GROUP, 92);
  assert.deepEqual(empty.children[1].children[1].children.map(({ id, size }) => [id, size]), [["terminals-head", undefined]]);
  assert.deepEqual(groupIn(LAYOUT), EMPTY_GROUP);
});

test("only the terminals started here are shown by themselves, the newest first", () => {
  const all = [terminal("t1"), terminal("t2"), terminal("t9", { startedHere: false })];
  assert.deepEqual(presentGroup(EMPTY_GROUP, all).shown, ["t2"]);
  assert.deepEqual(presentGroup({ shown: ["t9", "t1", "t5"], direction: "row" }, all).shown, ["t1"]);
  assert.deepEqual(presentGroup(EMPTY_GROUP, [all[2]]).shown, []);
  assert.deepEqual(withTerminal({ shown: ["a", "b", "c", "d"], direction: "row" }, "e", "column"), { shown: ["b", "c", "d", "e"], direction: "column" });
  assert.ok(isSameGroup({ shown: ["a"], direction: "row" }, { shown: ["a"], direction: "column" }));
});

test("closing asks first only when something else than the shell runs", () => {
  assert.deepEqual([terminal("t1"), terminal("t1", { program: "node" }), terminal("t1", { program: "sh", script: "p/dev" }), terminal("t1", { program: "node", state: { kind: "ended", exitCode: 0 } })].map(isBusy), [false, true, true, false]);
});

test("a selection is read across wrapped rows and wide characters, whichever end was dragged", () => {
  const cells = (text) => [...text].map((one) => ({ text: one === " " ? "" : one, wide: one === "日" }));
  const rows = [{ cells: cells("$ ls   "), wrapped: false }, { cells: cells("un 日"), wrapped: true }, { cells: cells("suite  "), wrapped: false }];
  const selection = { start: { row: 10, col: 2 }, end: { row: 12, col: 4 } };
  assert.equal(selectedText(rows, 10, selection), "ls\nun 日suite");
  assert.equal(selectedText(rows, 10, { start: selection.end, end: selection.start }), "ls\nun 日suite");
});

test("the panel takes the whole room, then finds its own size again", () => {
  const nodes = { panel: "panel", chat: "chat" };
  const threads = { id: "threads", type: "row", children: [block("chat"), { id: "panel", type: "column", size: { px: 700 }, min: 320, max: 1200, children: [block("diff")] }] };
  const big = maximizedLayout(threads, nodes);
  assert.deepEqual([big.children[0].hidden, big.children[1].size, "max" in big.children[1]], [true, { weight: 1 }, false]);
  assert.deepEqual(restoredLayout(big, nodes, { size: { px: 700 }, max: 1200 }), threads);
  assert.deepEqual(restoredLayout(big, nodes, null).children[1].size, { weight: 2 });
});

test("a settled thread leaves behind only the idle terminals started from it", () => {
  const all = [terminal("t1"), terminal("t2", { program: "vite" }), terminal("t3", { startedHere: false }), terminal("t4"), terminal("t5"), terminal("t6", { state: { kind: "ended", exitCode: 0 } })];
  const from = (thread, address) => ({ thread, startedAt: `2026-12-22T10:0${address.slice(1)}:00Z` });
  const origins = { t1: from("a", "t1"), t2: from("a", "t2"), t3: from("a", "t3"), t4: from("b", "t4"), t5: { thread: "a", startedAt: "2026-12-01T00:00:00Z" }, t6: from("a", "t6") };
  assert.deepEqual(leftBehind(origins, "a", all).map(({ address }) => address), ["t1", "t6"], "not a busy one, one of another program, of another thread, nor an address given again");
});

test("the shell chosen is run as a login shell, and nothing else can slip in", () => {
  assert.deepEqual(shellCommand("/opt/homebrew/bin/fish"), { command: "exec /opt/homebrew/bin/fish -l" });
  assert.deepEqual([shellCommand(null), shellCommand("/bin/sh; rm -rf x")], [{}, {}]);
});
