// The workflows tab and the usage page over a made-up engine: filters, what waits, going on with a run, families.

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { click, context, eventually, find, host, textOf } from "./views-host.js";

const { WorkflowsScreen } = await import("../../mods/benni-code/views/workflows.js");
const { UsageScreen } = await import("../../mods/benni-code/views/usage.js");
const { goTo, takeDraft } = await import("../../mods/benni-code/client-navigation.js");

const AT = "2026-12-22T10:00:00Z";
const facts = (id, thread, name, status) => ({ id, thread, name, description: `Description ${id}`, status, startedAt: AT, durationMs: status === "running" ? null : 1000, agents: { total: 2, done: 1, failed: 0 }, tokens: null, toolCalls: null, error: null });
const RUNS = [facts("r1", "t1", "revue", "running"), facts("r2", "t1", "audit", "failed"), facts("r3", "t2", "revue", "running")];
const THREADS = [{ id: "t1", title: "Un", folder: "/x", status: { kind: "waiting", for: "approval" } }, { id: "t2", title: "Deux", folder: "/x", status: { kind: "waiting", for: "answer" } }];

let asked;
let answers;
const engine = () => ({
  owner: undefined, problem: null, state: { epoch: "e", topics: { usage: { rev: 1 } } }, shell: { projects: [], threads: THREADS, models: [], accounts: [], settings: {} }, stop() {}, refollow() {}, topicProblem: () => null,
  topic: (name) => (name.startsWith("workflows:") ? { runs: RUNS } : name.startsWith("workflow:") ? { ...RUNS.find(({ id }) => name.endsWith(`/${id}`)), phases: [], logs: [], result: null } : null),
  follow(cx, _topics, onChange = () => {}) { onChange(cx); },
  async rpc(method, params) { asked.push([method, params]); return answers[method] ?? null; },
  act(cx, method, params, then) { this.rpc(method, params).then((result) => then?.(result, cx)); },
});
function mount(Screen) {
  const screen = new Screen(engine());
  screen.init(context());
  return screen;
}
const shown = (screen) => textOf(screen.render(context())).join("\n");
const press = (screen, id) => click(find(screen.render(context()), id));

beforeEach(() => {
  asked = [];
  answers = {};
  host.layout = { id: "main-stack", active: "threads", children: [{ id: "panel" }] };
  goTo({ kind: "thread", id: "t1" });
});

test("runs held up by a question are said first, and the list keeps to one workflow", () => {
  const screen = mount(WorkflowsScreen);
  assert.ok(shown(screen).includes("« Un » demande une autorisation") && shown(screen).includes("« Deux » pose une question"));
  press(screen, "workflow-name");
  press(screen, "workflow-names-2");
  assert.ok(shown(screen).includes("Description r2") && !shown(screen).includes("Description r1"));
});

test("a run that ended too early is taken up by a message to read first; stopping one asks before", async () => {
  const screen = mount(WorkflowsScreen);
  screen.openRun(RUNS[1], context());
  press(screen, "run-resume");
  assert.ok(takeDraft().text.includes('resumeFromRunId "r2"'));
  assert.deepEqual(asked, [], "nothing is sent");
  screen.openRun(RUNS[0], context());
  press(screen, "run-stop");
  assert.deepEqual(asked, []);
  press(screen, "run-stop-items-1");
  assert.deepEqual(asked, [["thread.stop", { id: "t1" }]]);
});

test("the versions of a model come together and apart again without asking the engine", async () => {
  const totals = (name, tokens, costUsd) => ({ ...name, tokens: { input: tokens, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0 }, totalTokens: tokens, messages: 1, threads: 1, costUsd, costByKind: { input: costUsd, cacheRead: 0, cacheWrite: 0, output: 0 }, cacheSavingsUsd: 0, unpricedMessages: 0, unpricedTokens: 0 });
  const models = [totals({ model: "claude-opus-5-6" }, 30, 3), totals({ model: "claude-opus-5-5" }, 10, 1)];
  answers["usage.summary"] = { since: "2026-12-22", until: "2026-12-22", timeZone: "Europe/Paris", readAt: AT, reading: null, totals: totals({}, 40, 4), days: [{ ...totals({ day: "2026-12-22" }, 40, 4), models: models.map(({ model, totalTokens, costUsd }) => ({ model, totalTokens, costUsd })) }], hours: null, models, projects: [], accounts: [], prices: { source: "x", fetchedAt: AT, problem: null, overrides: [] } };
  answers["usage.calendar"] = { days: [] };
  answers["usage.threads"] = { threads: [] };
  localStorage.removeItem("usage.view");
  host.layout = { id: "main-stack", active: "usage", children: [] };
  const screen = mount(UsageScreen);
  await eventually(() => shown(screen).includes("Opus 5.6"), `the models (${screen.problem})`, 900);
  const before = asked.length;
  press(screen, "usage-families");
  assert.ok(!shown(screen).includes("Opus 5.6") && shown(screen).includes("Opus"));
  assert.equal(screen.rows().length, 1);
  assert.equal(screen.rows()[0].value, 4);
  press(screen, "usage-families");
  assert.equal(screen.rows().length, 2);
  assert.equal(asked.length, before);
});
