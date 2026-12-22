// The terminals' view over a made-up engine: which terminals a settled thread takes with it, and how one is started.

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { context, eventually, host } from "./views-host.js";

globalThis.herdrStub.herdr.terminalRows = () => null;
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    const misses = url === "herdr-stub:herdr" && !String(loaded.source).includes("export const terminalRows =");
    return misses ? { ...loaded, source: `${loaded.source}\nexport const terminalRows = host.terminalRows;` } : loaded;
  },
});
const { TerminalsScreen } = await import("../../mods/benni-code/views/terminals.js");
const { goTo } = await import("../../mods/benni-code/client-navigation.js");
const { choosePreference } = await import("../../mods/benni-code/views/settings-preferences.js");

const STARTED = "2026-12-22T10:00:00Z";
const terminal = (address, program = "fish") => ({ address, name: null, title: "", folder: "/x", program, state: { kind: "running" }, startedAt: STARTED, startedHere: true, script: null });
let asked;
let running;
let thread;
function mount() {
  const engine = {
    owner: undefined, state: { topics: {} }, shell: { projects: [], threads: [thread] }, thread: () => null, topic: () => ({ terminals: running }), refollow() {}, stop() {},
    follow(_cx, _topics, onChange) { this.onChange = onChange; },
    async rpc(method, params) { asked.push([method, params]); return method === "machine.terminals" ? { terminals: running } : null; },
    act(cx, method, params, then) { asked.push([method, params]); then?.(terminal(`t${asked.length}`), cx); },
  };
  const screen = new TerminalsScreen(engine);
  screen.init(context());
  engine.onChange(context());
  return screen;
}
const settle = (screen) => { screen.engine.shell.threads = [{ ...thread, settledAt: STARTED }]; screen.engine.onChange(context()); };
const ended = () => asked.filter(([method]) => method === "machine.endTerminal").map(([, { address }]) => address);

beforeEach(() => {
  asked = [];
  host.shared.clear();
  localStorage.removeItem("terminals.origins");
  host.layout = { id: "main-stack", active: "threads", children: [] };
  thread = { id: "t1", folder: "/x", settledAt: null };
  goTo({ kind: "thread", id: "t1" });
});

test("a settled thread takes its idle terminals with it, once, and leaves the busy ones and those of others", async () => {
  running = [terminal("t1", "fish"), terminal("t2", "vite"), terminal("t9")];
  const screen = mount();
  screen.noteOrigin(running[0]);
  screen.noteOrigin(running[1]);
  settle(screen);
  await eventually(() => ended().length > 0, "the end of the idle one");
  settle(screen);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(ended(), ["t1"]);
  assert.deepEqual(Object.keys(JSON.parse(localStorage.getItem("terminals.origins"))), ["t2"]);
});

test("they stay when the person prefers, and the shell chosen starts the next ones", async () => {
  running = [terminal("t1")];
  choosePreference("endWithThread", false);
  choosePreference("terminalShell", "/bin/bash");
  const screen = mount();
  screen.noteOrigin(running[0]);
  settle(screen);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(ended(), []);
  screen.command("terminal-new", context());
  assert.deepEqual(asked.find(([method]) => method === "machine.startTerminal")[1], { folder: "/x", command: "exec /bin/bash -l" });
});
