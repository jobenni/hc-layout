// The pages on a real engine of their own, with a fake Claude: what a person presses reaches the engine.

import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { EngineUnderTest } from "./engine-harness.js";
import { click, context, eventually, find, host, textOf } from "./views-host.js";

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { currentPlace } = await import("../../mods/benni-code/client-navigation.js");
const { ScheduleScreen } = await import("../../mods/benni-code/views/schedule.js");
const { WorkflowsScreen } = await import("../../mods/benni-code/views/workflows.js");
const { UsageScreen } = await import("../../mods/benni-code/views/usage.js");

// The text states of the host can be freed; views-host.js has no page that does it.
Object.getPrototypeOf(globalThis.herdrStub["gpui-base"].InputState.new({})).release ??= () => true;

let engine;
let project;
before(async () => {
  engine = await new EngineUnderTest().start();
  project = await engine.rpc("project.add", { folder: engine.repository });
});
after(async () => { await engine.end(); setTimeout(() => process.exit(), 50).unref(); });

const mounted = [];
afterEach(() => { for (const screen of mounted.splice(0)) screen.engine.stop(); });
function mount(Screen) {
  const screen = new Screen(new EngineClient({ engine: engine.state }, {}));
  mounted.push(screen);
  screen.init(context());
  return screen;
}
const textIn = (screen) => textOf(screen.render(context())).join("\n");
const shows = (screen, text) => eventually(() => textIn(screen).includes(text), `« ${text} » (${JSON.stringify(host.notified)})`);
const press = (screen, id) => click(find(screen.render(context()), id));

test("a task is made from the form, with the engine's own next times under it", async () => {
  const screen = mount(ScheduleScreen);
  await shows(screen, "Aucune tâche planifiée");
  await eventually(() => screen.engine.shell, "the shell");
  press(screen, "new-task");
  await shows(screen, "Prochains passages");
  press(screen, "form-save");
  await shows(screen, "Donne un nom à la tâche.");
  const { form } = screen;
  form.fields.title.type("Trier les issues");
  form.fields.prompt.type("Trie les nouvelles issues");
  form.fields.time.set_value("");
  form.fields.time.type("8h15");
  form.choose({ project: project.id }, context());
  press(screen, "day-0");
  press(screen, "day-6");
  await shows(screen, "à 08:15");
  press(screen, "form-save");
  await shows(screen, "En semaine à 08:15");
  const { tasks: [task] } = await engine.rpc("schedule.list");
  assert.deepEqual([task.title, task.enabled, task.timing.expressions], ["Trier les issues", true, ["15 8 * * 1,2,3,4,5"]]);
});

test("a task is suspended, run now into its thread, and deleted only once confirmed", async () => {
  const screen = mount(ScheduleScreen);
  await shows(screen, "Trier les issues");
  const { tasks: [{ id }] } = await engine.rpc("schedule.list");
  press(screen, `enable-${id}`);
  await shows(screen, "Suspendue");
  press(screen, `run-${id}`);
  await eventually(() => currentPlace().kind === "thread", "the thread to open");
  await shows(screen, "thread lancé · à la main");
  screen.openHistory((await engine.rpc("schedule.list")).tasks[0], context());
  await shows(screen, "Ouvrir le thread");
  screen.history = null;
  press(screen, `more-${id}`);
  press(screen, `task-items-${id}-3`);
  await shows(screen, "Supprimer « Trier les issues » ?");
  press(screen, "dialog-cancel");
  assert.equal((await engine.rpc("schedule.list")).tasks.length, 1);
  press(screen, `more-${id}`);
  press(screen, `task-items-${id}-3`);
  press(screen, "dialog-confirm");
  await shows(screen, "Aucune tâche planifiée");
});

test("a thread without workflow says so, and every thread can be shown", async () => {
  const screen = mount(WorkflowsScreen);
  await shows(screen, "Ce thread n'a lancé aucun workflow.");
  press(screen, "workflow-scope-true");
  await shows(screen, "Quand Claude enchaîne des agents");
});

test("the usage page asks for its figures and keeps the choice of metric", async () => {
  const screen = mount(UsageScreen);
  await shows(screen, "Totaux");
  press(screen, "metric-tokens");
  assert.match(textIn(screen), /Jetons par jour/);
  assert.equal(new UsageScreen(screen.engine).view.metric, "tokens");
  screen.command("usage-limits", context());
  assert.match(textIn(screen), /5 heures\n76 %\nrestants/);
  press(screen, "limit-side-true");
  assert.match(textIn(screen), /24 %\nutilisés/);
});
