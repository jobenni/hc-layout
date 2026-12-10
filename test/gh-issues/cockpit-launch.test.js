import { test } from "node:test";
import assert from "node:assert/strict";
import { issueLaunchTarget, sessionAgent } from "../../mods/gh-issues/cockpit-launch.js";

test("Lancer Claude hands the Cockpit the issue, its repo, its machine and what Claude should do with it", () => {
  const issue = { number: 42, title: "Le cast de since", url: "https://github.com/j/x/issues/42", assignees: [] };
  assert.deepEqual(issueLaunchTarget(issue, { machine: null, repoMain: "/Users/j/Code/x", prompt: "Traite l'issue https://github.com/j/x/issues/42" }), {
    issue: { url: "https://github.com/j/x/issues/42", number: 42, title: "Le cast de since", machine: "", repo: "/Users/j/Code/x", prompt: "Traite l'issue https://github.com/j/x/issues/42" },
  });
  assert.equal(issueLaunchTarget(issue, { machine: "wsl", repoMain: "/home/j/x", prompt: "p" }).issue.machine, "wsl");
});

const cache = {
  "": { state: "ready", tasks: [
    { id: 3, status: "closed", branch: "issue-42-le-cast", terminal: "t9", sessionId: "s3", updatedAt: "2026-12-10T10:00:00Z" },
    { id: 7, status: "running", branch: "issue-42-le-cast", terminal: "t2", sessionId: "s7", updatedAt: "2026-12-10T09:00:00Z" },
    { id: 8, status: "paused", branch: "issue-8-autre", terminal: null, sessionId: "s8", updatedAt: "2026-12-10T09:00:00Z" },
  ] },
  wsl: { state: "ready", tasks: [{ id: 1, status: "running", branch: "issue-42-le-cast", terminal: "t2", sessionId: "s1" }] },
};
const agent = (address) => ({ address, pane: `p-${address}` });

test("Ouvrir la session goes to the agent of the Cockpit task on the session's branch, on that machine", () => {
  assert.equal(sessionAgent(cache, null, "issue-42-le-cast", [agent("t1"), agent("t2"), agent("wsl/t2")], []).pane, "p-t2");
  assert.equal(sessionAgent(cache, "wsl", "issue-42-le-cast", [agent("t2"), agent("wsl/t2")], []).pane, "p-wsl/t2");
});

test("a task whose agent is not linked yet is found by its session in a live terminal's argv", () => {
  const terminals = [{ address: "t5", state: "live", argv: ["sh", "-c", "…", "sh", "--resume", "s8"] }];
  assert.equal(sessionAgent(cache, null, "issue-8-autre", [agent("t5")], terminals).pane, "p-t5");
});

test("no task on the branch, a closed one only, or no live agent: the panel opens the worktree as before", () => {
  assert.equal(sessionAgent(cache, null, "issue-9-x", [agent("t2")], []), null);
  assert.equal(sessionAgent({ "": { tasks: [cache[""].tasks[0]] } }, null, "issue-42-le-cast", [agent("t9")], []), null);
  assert.equal(sessionAgent(cache, null, "issue-8-autre", [agent("t5")], []), null);
  assert.equal(sessionAgent(undefined, null, "issue-8-autre", [], []), null);
});
