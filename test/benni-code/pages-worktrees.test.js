import { test } from "node:test";
import assert from "node:assert/strict";
import { click, context, eventually, find, host, textOf } from "./views-host.js";

const { WorktreeCleanup, worktreesReport } = await import("../../mods/benni-code/views/settings-worktrees.js");
const { tokens } = await import("../../mods/benni-code/ui/tokens.js");

const report = (name, extra = {}) => ({ folder: `/w/${name}`, project: "p", branch: name, head: `head-${name}`, threads: [], doneBecause: ["merged"], obstacles: [], removable: true, ignored: [], losesForGood: [], ...extra });
const WORKTREES = [report("fini", { ignored: [".env", "node_modules/"], losesForGood: [".env"] }), report("propre"), report("garde", { removable: false, obstacles: ["2 commits jamais poussés"] })];

test("nothing leaves the disk before the person has seen, and accepted, what is kept nowhere else", async () => {
  const asked = [];
  const engine = { shell: { threads: [], projects: [{ id: "p", name: "Agenda" }] }, async rpc(method, params) {
    asked.push([method, params]);
    return method === "worktree.report" ? { worktrees: WORKTREES } : { results: params.worktrees.map(({ folder }) => ({ folder, removed: true, problem: null })) };
  } };
  const cleanup = new WorktreeCleanup(engine);
  const page = { engine, worktrees: cleanup };
  const t = tokens();
  cleanup.load(context());
  await eventually(() => cleanup.found, "the report", 2000);
  const shown = textOf(worktreesReport(page, t)).join("\n");
  assert.ok(shown.includes("2 commits jamais poussés") && shown.includes("Perdrait pour de bon : .env"));
  assert.equal(find(worktreesReport(page, t), "pick-worktree-2"), null, "one that is kept cannot be picked");
  click(find(worktreesReport(page, t), "pick-all-worktrees"));
  click(find(worktreesReport(page, t), "remove-worktrees"));
  assert.ok(cleanup.isAsking);
  const question = textOf(cleanup.dialog(t)).join("\n");
  assert.ok(question.includes("Perdus pour de bon") && question.includes(".env") && question.includes("node_modules/"));
  cleanup.remove(context());
  assert.equal(asked.length, 1, "refused until accepted");
  click(find(cleanup.dialog(t), "cleanup-accept"));
  click(find(cleanup.dialog(t), "cleanup-confirm"));
  await eventually(() => asked.some(([method]) => method === "worktree.remove"), "the removal", 2000);
  assert.deepEqual(asked[1][1].worktrees, [{ folder: "/w/fini", head: "head-fini", losesForGood: [".env"] }, { folder: "/w/propre", head: "head-propre", losesForGood: [] }]);
  await eventually(() => host.notified.some(({ title }) => title === "2 worktrees supprimés"), "the word", 2000);
});
