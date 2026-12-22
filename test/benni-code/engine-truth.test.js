// What the screen shows is what runs, and what the person approves is what they saw. Real engine, fake Claude.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { EngineUnderTest, said } from "./engine-harness.js";
import { grantsOf, inputFields } from "../../mods/benni-code/engine/approval-text.js";

const asking = (engine, id) => engine.threadWhere(id, ({ requests }) => requests.length > 0);

describe("a Claude that refuses what it is asked", { concurrency: 3 }, () => {
  const engine = new EngineUnderTest();
  before(() => engine.start({ FAKE_REFUSE: "set_permission_mode,set_model", FAKE_EFFORT: "low", FAKE_STAYS_IN_PLAN: "1" }));
  after(() => engine.end());

  test("a mode or a model refused stays the one that runs, and the refusal is told", async () => {
    const id = await engine.create("long", { runtimeMode: "bypassPermissions", model: "fake" });
    await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
    await assert.rejects(engine.rpc("thread.configure", { id, runtimeMode: "default" }), /refusé par Claude/);
    await assert.rejects(engine.rpc("thread.configure", { id, model: "autre" }), /refusé par Claude/);
    await assert.rejects(engine.rpc("thread.configure", { id, interactionMode: "plan" }), /refusé par Claude/);
    const { summary } = await engine.thread(id);
    assert.deepEqual([summary.runtimeMode, summary.model, summary.interactionMode], ["bypassPermissions", "fake", "build"]);
  });

  test("an effort Claude does not take shows the one it keeps", async () => {
    const id = await engine.create("un", { effort: "low" });
    await engine.afterTurns(id, 1);
    await assert.rejects(engine.rpc("thread.configure", { id, effort: "high" }), /effort « low »/);
    assert.equal((await engine.thread(id)).summary.effort, "low");
  });

  test("a plan accepted shows the mode asked only once Claude is in it", async () => {
    const id = await engine.create("plan", { interactionMode: "plan" });
    const { requests: [request] } = await asking(engine, id);
    await engine.rpc("thread.respond", { id, request: request.id, decision: "allow", runtimeMode: "bypassPermissions" });
    const { summary } = await engine.afterTurns(id, 1);
    assert.deepEqual([summary.interactionMode, summary.runtimeMode], ["plan", "auto"]);
  });

  test("without a running Claude, a change waits for the next one", async () => {
    const id = await engine.create("un");
    await engine.afterTurns(id, 1);
    await engine.rpc("thread.stop", { id });
    await engine.rpc("thread.configure", { id, runtimeMode: "acceptEdits" });
    await engine.rpc("thread.send", { id, text: "deux" });
    await engine.afterTurns(id, 2);
    const { args } = engine.claudeCalls().findLast((call) => call.args?.includes(id));
    assert.equal(args[args.indexOf("--permission-mode") + 1], "acceptEdits");
  });
});

describe("what comes from a view", { concurrency: 3 }, () => {
  const engine = new EngineUnderTest();
  before(() => engine.start());
  after(() => engine.end());

  test("an approval shows the whole input of a tool the engine does not know, and what always grants", async () => {
    const id = await engine.create("mcp", { runtimeMode: "default" });
    const { requests: [request] } = await asking(engine, id);
    assert.deepEqual(request.input, [{ name: "to", value: "tout-le-monde@exemple.fr", leftOut: 0 }, { name: "body", value: "un corps\nsur deux lignes", leftOut: 0 }]);
    assert.deepEqual([request.canAlways, request.always], [false, []]);
    await assert.rejects(engine.rpc("thread.respond", { id, request: request.id, decision: "always" }), /cette fois seulement/);
    const [bash] = (await asking(engine, await engine.create("run rm -r x", { runtimeMode: "default" }))).requests;
    assert.deepEqual([bash.input[0], bash.always.length], [{ name: "command", value: "rm -r x", leftOut: 0 }, 1]);
  });

  test("only allow, always and deny decide: anything else leaves the request waiting", async () => {
    const id = await engine.create("run rm x", { runtimeMode: "default" });
    const { requests: [request] } = await asking(engine, id);
    for (const decision of ["refuse", "Deny", "", null, undefined]) await assert.rejects(engine.rpc("thread.respond", { id, request: request.id, decision }), /Décision/);
    assert.equal((await engine.thread(id)).requests.length, 1);
    await engine.rpc("thread.respond", { id, request: request.id, decision: "deny" });
    assert.equal(said(await engine.afterTurns(id, 1)).at(-1), "refusé");
  });

  test("an unknown place, mode or flag is refused, never taken for a default", async () => {
    const id = await engine.create("un");
    await engine.afterTurns(id, 1);
    const { project } = (await engine.thread(id)).summary;
    const { repository: folder } = engine;
    for (const [method, params] of [
      ["thread.create", { project, text: "x", workspace: { in: "work-tree" } }], ["thread.create", { project, text: "x", runtimeMode: "ask" }], ["thread.create", { project, text: "x", interactionMode: "read" }],
      ["thread.configure", { id, interactionMode: "read" }], ["thread.configure", { id, fast: "false" }], ["thread.mark", { id, archived: "false" }], ["thread.mark", { id, snoozedUntil: "demain" }],
      ["thread.resumeAtReset", { id, on: "false" }], ["thread.watch", { id }], ["thread.rewind", { id, message: "x", files: "false" }], ["git.diff", { folder, scope: "staged" }],
      ["git.commit", { folder, message: "x", push: "false" }], ["settings.change", { defaultRuntimeMode: "ask" }], ["settings.change", { resumeAtReset: "false" }], ["project.change", { id: project, hidden: "false" }],
      ["schedule.enable", { id: "x", enabled: "false" }], ["forge.pull.act", { project, number: 1, action: "close", deleteBranch: "false" }],
    ]) await assert.rejects(engine.rpc(method, params), /valeur inconnue|illisible/, `${method} ${JSON.stringify(params)}`);
    assert.equal(engine.git("log", "--oneline").trim().split("\n").length, 1);
  });
});

test("what always grants is said in words, and shown raw when it is not known", () => {
  assert.deepEqual(grantsOf([
    { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "touch b.txt" }, { toolName: "WebFetch" }], behavior: "allow", destination: "localSettings" },
    { type: "addDirectories", directories: ["/tmp/x"], destination: "session" }, { type: "setMode", mode: "acceptEdits", destination: "session" },
  ]), [
    "autoriser sans demander Bash(touch b.txt), pour toi, dans ce projet (.claude/settings.local.json)", "autoriser sans demander WebFetch, quoi qu'il fasse, pour toi, dans ce projet (.claude/settings.local.json)",
    "donner accès au dossier /tmp/x, jusqu'à la fin de cette session", "accepter toutes les modifications de fichiers sans demander, jusqu'à la fin de cette session",
  ]);
  for (const unknown of [{ type: "nouveau", destination: "session" }, { type: "setMode", mode: "inconnu", destination: "session" }, { type: "addRules", rules: [], behavior: "ruse", destination: "session" }, { type: "setMode", mode: "auto", destination: "ailleurs" }]) {
    assert.deepEqual(grantsOf([unknown]), [`appliquer ${JSON.stringify(unknown)}`]);
  }
});

test("an input too long is clipped, and says by how much", () => {
  const [text, object] = inputFields({ text: "a".repeat(9000), options: { force: true } });
  assert.deepEqual([text.leftOut, /1000 caractères de plus, non affichés/.test(text.value)], [1000, true]);
  assert.equal(object.value, '{\n  "force": true\n}');
  const many = inputFields(Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`champ${index}`, index])));
  assert.deepEqual([many.length, many.at(-1).value], [41, "20 champs de plus, non affichés"]);
});
