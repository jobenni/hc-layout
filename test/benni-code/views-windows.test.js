// Herdr on Windows: the engine runs in its WSL distro, started with the distro's own paths, and without WSL the
// screens say what to choose instead of trying.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { context, eventually, host } from "./views-host.js";

const real = globalThis.herdrStub.herdr;
let wsl = null;
globalThis.herdrStub.herdr = {
  ...real,
  appHome: () => "C:\\Users\\exemple\\.config\\herdr-app",
  home: () => "C:\\Users\\exemple",
  window: () => ({ platform: "windows", visible: true, active: true, fullscreen: false, buttons: true }),
  settings: () => ({ zoom: 1, ...(wsl ? { wsl } : {}) }),
  hc: (args) => { host.ran.push(["hc", args]); return Promise.resolve({ code: 0, stdout: args[0] === "run" ? JSON.stringify({ address: "t1" }) : "", stderr: "" }); },
  exec: (command, args, options) => (command === "/bin/sh" && args[1].includes("wslpath")
    ? Promise.resolve({ code: 0, stdout: `/home/exemple\n/mnt/c/Users/exemple/.config/herdr-app\n`, stderr: "" })
    : real.exec(command, args, options)),
};

const { EngineClient, execHome } = await import("../../mods/benni-code/client.js");

after(() => setTimeout(() => process.exit(), 50).unref());

const engineRuns = () => host.ran.filter(([name, args]) => name === "hc" && args[0] === "run");

test("without WSL, the engine is not started and the screens say where to choose a distro", async () => {
  const client = new EngineClient({}, {});
  client.follow(context(), () => ["shell"]);
  await eventually(() => client.problem?.includes("Réglages › Machines"), "the words about WSL");
  assert.deepEqual(engineRuns(), []);
  client.stop();
});

test("with WSL, the engine starts in the distro, from the app's folder as the distro spells it", async () => {
  wsl = "Ubuntu";
  const client = new EngineClient({}, {});
  client.follow(context(), () => ["shell"]);
  const [[, args]] = await eventually(() => engineRuns().length > 0 && engineRuns(), "the engine's start");
  client.stop();
  assert.equal(args[args.indexOf("--cwd") + 1], "/home/exemple");
  assert.equal(args.at(-1), "/mnt/c/Users/exemple/.config/herdr-app/mods/benni-code/engine/server.js");
  assert.equal(client.socket, "/home/exemple/.local/state/benni-engine/engine.sock");
  assert.equal(execHome(), "/home/exemple");
});
