import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Workflows, scriptMeta } from "../../mods/benni-code/engine/tools/workflows.js";

const THREAD = "37a7536d-aad4-4f2f-a667-b01d82ad8f57";
const SCRIPT = "export const meta = {\n  name: 'relire',\n  description: \"L'essai\",\n  phases: [{ title: 'Lire' }, { title: 'Écrire' }],\n}\nawait agent('x')\n";
const jsonl = (...lines) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");

async function session(t, { opened }) {
  const configDir = await mkdtemp(join(tmpdir(), "benni-workflows-"));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const folder = join(configDir, "projects/p", THREAD);
  const write = async (path, text) => { await mkdir(join(path, ".."), { recursive: true }); await writeFile(path, text); };
  await write(`${folder}.jsonl`, "");
  if (opened !== null) await write(join(configDir, "sessions/1.json"), JSON.stringify({ pid: process.pid, sessionId: THREAD, startedAt: opened }));
  const workflows = new Workflows({ sessions: () => [{ id: THREAD, path: `${folder}.jsonl` }], configDirs: () => [configDir] });
  return { folder, write, workflows };
}

async function begun({ folder, write }, id) {
  await write(join(folder, `workflows/scripts/relire-${id}.js`), SCRIPT);
  await write(join(folder, `subagents/workflows/${id}/journal.jsonl`), jsonl(
    { type: "launched" }, { type: "started", agentId: "a1", label: "lire:1", phase: "Lire" }, { type: "result", agentId: "a1", result: { ok: true } },
    { type: "started", agentId: "a2", label: "hors phase" },
  ));
  await write(join(folder, `subagents/workflows/${id}/agent-a2.meta.json`), JSON.stringify({ model: "opus" }));
  await write(join(folder, `subagents/workflows/${id}/agent-a2.jsonl`), jsonl(
    { type: "user", isSidechain: true, uuid: "u1", timestamp: "2026-12-22T10:00:00Z", message: { role: "user", content: "Relis" } },
    { type: "assistant", isSidechain: true, uuid: "u2", timestamp: "2026-12-22T10:00:01Z", message: { id: "m1", content: [{ type: "tool_use", id: "x1", name: "Read", input: { file_path: "/a.js" } }] } },
  ));
}

test("a script's meta is read without running it", () => {
  assert.deepEqual(scriptMeta(SCRIPT), { name: "relire", description: "L'essai", phases: ["Lire", "Écrire"] });
  assert.deepEqual(scriptMeta("autre chose"), { name: null, description: null, phases: [] });
});

test("a run in progress shows its phases, agents and what they do", async (t) => {
  const all = await session(t, { opened: 0 });
  await begun(all, "wf_1");
  const { runs: [run] } = await all.workflows.list({ thread: THREAD });
  assert.deepEqual([run.name, run.status, run.phases, run.agents], ["relire", "running", 3, { total: 2, done: 1, failed: 0 }]);
  const { phases } = await all.workflows.run({ thread: THREAD, id: "wf_1" });
  assert.deepEqual(phases.map(({ title, agents }) => [title, agents.map(({ label, state }) => `${label} ${state}`)]), [["Lire", ["lire:1 done"]], ["Écrire", []], [null, ["hors phase running"]]]);
  assert.deepEqual([phases[2].agents[0].model, phases[2].agents[0].lastActivity], ["opus", "Lecture · /a.js"]);
  const { items, revision } = await all.workflows.transcript({ thread: THREAD, id: "wf_1", agent: "a2" });
  assert.deepEqual(items.map(({ kind }) => kind), ["user", "tool"]);
  assert.equal((await all.workflows.transcript({ thread: THREAD, id: "wf_1", agent: "a2", revision })).items, null);
});

test("without the process that started it, an unfinished run is interrupted", async (t) => {
  for (const opened of [null, Date.now() + 60000]) {
    const all = await session(t, { opened });
    await begun(all, "wf_1");
    const { status, phases } = await all.workflows.run({ thread: THREAD, id: "wf_1" });
    assert.deepEqual([status, phases[2].agents[0].state], ["interrupted", "stopped"]);
  }
});

test("an ended run is told by its own file", async (t) => {
  const all = await session(t, { opened: 0 });
  await begun(all, "wf_2");
  await all.write(join(all.folder, "workflows/wf_2.json"), JSON.stringify({
    workflowName: "relire", summary: "L'essai", status: "killed", startTime: 1797936737197, durationMs: 5000, phases: [{ title: "Lire" }], totalTokens: 12, totalToolCalls: 3, result: { fin: 1 }, logs: ["un"], error: "Workflow aborted",
    workflowProgress: [{ type: "workflow_phase", title: "Lire" }, { type: "workflow_agent", index: 1, agentId: "a1", label: "lire:1", phaseTitle: "Lire", state: "done", tokens: 12 }, { type: "workflow_agent", index: 2, agentId: "a2", label: "lire:2", phaseTitle: "Lire", state: "progress" }],
  }));
  const run = await all.workflows.run({ thread: THREAD, id: "wf_2" });
  assert.deepEqual([run.status, run.durationMs, run.tokens, run.result, run.logs, run.error], ["stopped", 5000, 12, { fin: 1 }, ["un"], "Workflow aborted"]);
  assert.deepEqual(run.phases[0].agents.map(({ state }) => state), ["done", "stopped"]);
});

test("ids never become paths", async (t) => {
  const { workflows } = await session(t, { opened: null });
  await assert.rejects(workflows.run({ thread: THREAD, id: "../x" }), /inconnu/);
  await assert.rejects(workflows.transcript({ thread: THREAD, id: "wf_1", agent: "../../x" }), /inconnu/);
  await assert.rejects(workflows.run({ thread: "autre", id: "wf_1" }), /Thread inconnu/);
});
