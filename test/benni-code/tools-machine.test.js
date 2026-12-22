import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { availableMemory, cpuLevel, diskLevel, memoryLevel } from "../../mods/benni-code/engine/tools/machine-load.js";
import { devServers, parseListeners, parseOrigins, placeOf, stopServer } from "../../mods/benni-code/engine/tools/servers.js";
import { installedEditors, openingCommand } from "../../mods/benni-code/engine/tools/editors.js";
import { Terminals } from "../../mods/benni-code/engine/tools/terminals.js";

const GIB = 1024 ** 3;

test("memory counts what macOS can give at once, and each gauge has its alarm", () => {
  const vmStat = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:   100.\nPages active:  900.\nPages inactive: 50.\nPages speculative: 10.\n";
  assert.equal(availableMemory(vmStat), 160 * 16384);
  assert.throws(() => availableMemory("rien"), /illisible/);
  assert.deepEqual([cpuLevel(100, 1), cpuLevel(50, 9), cpuLevel(95, 2), cpuLevel(95, 3)], ["none", "none", "elevated", "severe"]);
  assert.deepEqual([1, 2, 4].map(memoryLevel), ["none", "elevated", "severe"]);
  assert.deepEqual([100, 15, 4].map((free) => diskLevel(free * GIB, 460 * GIB)), ["none", "elevated", "severe"]);
});

test("a listener counts once per port, and only when this Mac can reach it locally", () => {
  const output = "p10\ncnode\nf1\nn127.0.0.1:3000\nf2\nn[::1]:3000\nf3\nn192.168.1.4:9000\np11\ncbun\nf1\nn*:4000\n";
  assert.deepEqual(parseListeners(output), [{ pid: 10, port: 3000, program: "node" }, { pid: 11, port: 4000, program: "bun" }]);
});

test("nothing of a process's environment is kept but its session and its terminal", () => {
  const session = "37a7536d-aad4-4f2f-a667-b01d82ad8f57";
  assert.deepEqual([...parseOrigins(` 10 node x.js SECRET=abc CLAUDE_CODE_SESSION_ID=${session} HC_TERMINAL_ID=t7\n 11 bun\n`)], [
    [10, { thread: session, terminal: "t7" }], [11, { thread: null, terminal: null }],
  ]);
});

test("a folder belongs to its deepest known place, never to the home folder", () => {
  const places = [{ folder: homedir(), project: "~" }, { folder: "/code", project: "a" }, { folder: "/code/b", project: "b" }];
  assert.equal(placeOf("/code/b/web", places).project, "b");
  assert.equal(placeOf("/code/bis", places).project, "a");
  assert.equal(placeOf(`${homedir()}/x`, places), null);
});

test("a server started in a project is found there, and stops when asked", async (t) => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "benni-server-")));
  const server = spawn(process.execPath, ["-e", "require('http').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })"], { cwd: folder, stdio: ["ignore", "pipe", "inherit"] });
  t.after(async () => { server.kill("SIGKILL"); await rm(folder, { recursive: true, force: true }); });
  const port = Number(String((await once(server.stdout, "data"))[0]));
  const places = [{ folder, project: "p1" }];
  const [found, ...others] = await devServers({ places });
  assert.deepEqual([others.length, found.port, found.pid, found.folder, found.project], [0, port, server.pid, folder, "p1"]);
  await assert.rejects(stopServer({ pid: process.pid, port, places }), /Plus aucun serveur/);
  assert.deepEqual(await stopServer({ pid: server.pid, port, places }), { stopped: true });
  assert.deepEqual(await devServers({ places }), []);
});

test("an editor on the PATH opens a folder, or a file at its line", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "benni-editor-"));
  const path = process.env.PATH;
  t.after(async () => { process.env.PATH = path; await rm(folder, { recursive: true, force: true }); });
  for (const command of ["zed", "webstorm"]) { await writeFile(join(folder, command), "#!/bin/sh\n"); await chmod(join(folder, command), 0o755); }
  process.env.PATH = folder;
  const ids = (await installedEditors()).map(({ id }) => id);
  assert.ok(ids.includes("zed") && ids.includes("webstorm") && ids.at(-1) === "finder");
  assert.deepEqual(await openingCommand({ folder: "/p", editor: "zed", file: "a.js", line: 3 }), [join(folder, "zed"), ["/p", "/p/a.js:3"]]);
  assert.deepEqual(await openingCommand({ folder: "/p", editor: "webstorm", file: "a.js", line: 3 }), [join(folder, "webstorm"), ["--line", "3", "/p/a.js"]]);
  assert.deepEqual(await openingCommand({ folder: "/p", editor: "finder", file: "a.js" }), ["open", ["-R", "/p/a.js"]]);
  await assert.rejects(openingCommand({ folder: "/p", editor: "inconnu" }), /introuvable/);
});

function fakeHc() {
  const terminals = new Map([["t1", { address: "t1", cwd: "/p", argv: ["fish"], state: "live", created_ms: 1, labels: {} }]]);
  const calls = [];
  const valuesOf = (args, flag) => args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));
  const hc = async ([verb, ...args]) => {
    calls.push(verb);
    if (verb === "ls") {
      const wanted = valuesOf(args, "--label").map((label) => label.split("="));
      return JSON.stringify({ terminals: [...terminals.values()].filter(({ labels }) => wanted.every(([key, value]) => labels[key] === value)) });
    }
    if (verb === "run") {
      const address = `t${terminals.size + 10}`;
      terminals.set(address, { address, cwd: valuesOf(args, "--cwd")[0], argv: args.includes("--") ? args.slice(args.indexOf("--") + 1, -1) : ["fish"], state: "live", created_ms: terminals.size + 10, labels: Object.fromEntries(valuesOf(args, "--label").map((label) => label.split("="))) });
      return JSON.stringify({ address });
    }
    if (verb === "get") return JSON.stringify(terminals.get(args[0]));
    if (verb === "kill") terminals.get(args[0]).state = "finished";
    if (verb === "rm") terminals.delete(args[0]);
    return "";
  };
  return { hc, terminals, calls };
}

test("only terminals started from here can be ended", async () => {
  const { hc, terminals, calls } = fakeHc();
  const all = new Terminals({ hc, ownAddress: null });
  await assert.rejects(all.end("t1"), /pas été ouvert d'ici/);
  assert.ok(!calls.includes("kill"));
  const { address, startedHere } = await all.start("/p/sous");
  assert.equal(startedHere, true);
  assert.deepEqual((await all.list("/p")).map((terminal) => terminal.address), ["t1", address]);
  assert.deepEqual(await new Terminals({ hc, ownAddress: "t1" }).list("/p/"), await all.list("/p/sous"));
  await all.end(address);
  assert.deepEqual([...terminals.keys()], ["t1"]);
});

test("a script runs once per checkout, and again once it ended", async () => {
  const { hc, terminals } = fakeHc();
  const all = new Terminals({ hc, ownAddress: null });
  const project = { id: "p1", scripts: [{ id: "dev", name: "Dev", command: "npm run dev", icon: "play" }] };
  const first = await all.startScript(project, "dev", "/p");
  assert.equal((await all.startScript(project, "dev", "/p")).address, first.address);
  assert.notEqual((await all.startScript(project, "dev", "/p2")).address, first.address);
  terminals.get(first.address).state = "finished";
  terminals.get(first.address).exit_code = 1;
  assert.deepEqual((await all.scripts(project, "/p"))[0].terminal.state, { kind: "ended", exitCode: 1 });
  await all.startScript(project, "dev", "/p");
  assert.equal([...terminals.values()].filter(({ cwd, labels }) => cwd === "/p" && labels["benni.script"]).length, 1);
  await assert.rejects(all.startScript(project, "absent", "/p"), /n'a pas ce script/);
});
