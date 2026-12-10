import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LINKED_WORKTREES_SCRIPT, folderInUse, leftoverCandidates, leftoverKeys, withMachineLeftovers } from "../../mods/benni-cockpit/leftover-worktrees.js";

const task = (id, status, fields = {}) => ({ id, status, folder: `/w/${id}`, ...fields });

test("only done tasks with a worktree folder are looked at, each folder once", () => {
  const tasks = [task(1, "closed"), task(2, "running"), task(3, "closed", { folder: "" }), task(4, "closed", { worktree: false }), task(5, "closed", { folder: "/w/1" })];
  assert.deepEqual(leftoverCandidates(tasks), ["/w/1"]);
});

test("the folders the script printed become task keys of that machine", () => {
  const tasks = [task(1, "closed"), task(2, "closed"), task(3, "running", { folder: "/w/9" })];
  assert.deepEqual(leftoverKeys("eve", tasks, "/w/1\n"), { "eve|1": true });
  assert.deepEqual(leftoverKeys("", tasks, ""), {});
});

test("a done task's folder that a task in progress reuses is no leftover", () => {
  const tasks = [task(1, "closed"), task(3, "paused", { folder: "/w/1" })];
  assert.equal(folderInUse(tasks, "/w/1"), true);
  assert.deepEqual(leftoverCandidates(tasks), []);
  assert.deepEqual(leftoverKeys("eve", tasks, "/w/1\n"), {});
});

test("a machine's look replaces only its own keys", () => {
  assert.deepEqual(withMachineLeftovers({ "eve|1": true, "|2": true }, "eve", { "eve|3": true }), { "|2": true, "eve|3": true });
  assert.deepEqual(withMachineLeftovers({ "eve|1": true, "|2": true }, "", {}), { "eve|1": true });
});

test("the script prints linked worktrees (a .git file), not main checkouts nor missing folders", () => {
  const root = mkdtempSync(join(tmpdir(), "leftovers-"));
  const linked = join(root, "linked");
  const main = join(root, "main with space");
  mkdirSync(linked);
  writeFileSync(join(linked, ".git"), "gitdir: /elsewhere\n");
  mkdirSync(join(main, ".git"), { recursive: true });
  const stdout = execFileSync("sh", ["-c", LINKED_WORKTREES_SCRIPT, "sh", linked, main, join(root, "gone")], { encoding: "utf8" });
  assert.equal(stdout, `${linked}\n`);
});
