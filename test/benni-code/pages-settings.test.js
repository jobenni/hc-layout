// The settings page on an engine and a Herdr folder of its own: each choice lands where it acts.

import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineUnderTest } from "./engine-harness.js";
import { click, context, eventually, find, host, textOf, turnEnd } from "./views-host.js";

const herdrHome = mkdtempSync(join(tmpdir(), "bh-"));
const ONLY_HERE = {
  appHome: () => herdrHome,
  readTextFile: (path) => readFile(path, "utf8").catch(() => null),
  fonts: () => ["Geist", "JetBrains Mono"],
  themes: () => [{ name: "nuit", light: false, colors: { background: "#000000", foreground: "#ffffff", ansi1: "#ff0000" } }, { name: "jour", light: true, colors: { background: "#ffffff", foreground: "#000000" } }],
  keys: () => [{ section: "global", keys: "cmd-t", action: "tab.new" }],
  machines: () => [{ name: null, layout: "ready" }, { name: "vps", layout: "unavailable" }],
  updates: () => ({ app: { version: "0.1.21", available: null }, core: { version: "0.1.23" } }),
};
Object.assign(globalThis.herdrStub.herdr, ONLY_HERE);
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (url !== "herdr-stub:herdr") return loaded;
    const missing = Object.keys(ONLY_HERE).filter((name) => !String(loaded.source).includes(`export const ${name} =`));
    return { ...loaded, source: `${loaded.source}\n${missing.map((name) => `export const ${name} = host.${name};`).join("\n")}` };
  },
});

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { SettingsScreen } = await import("../../mods/benni-code/views/settings.js");

let engine;
let project;
before(async () => {
  host.layout = { id: "main-stack", active: "settings", children: [] };
  engine = await new EngineUnderTest().start();
  project = await engine.rpc("project.add", { folder: engine.repository });
});
after(async () => { await engine.end(); rmSync(herdrHome, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });

const mounted = [];
afterEach(() => { for (const screen of mounted.splice(0)) screen.engine.stop(); });
async function open(section) {
  const screen = new SettingsScreen(new EngineClient({ engine: engine.state }, {}));
  mounted.push(screen);
  screen.init(context());
  await eventually(() => screen.engine.shell, "the shell");
  screen.command(`settings-${section}`, context());
  return screen;
}
const textIn = (screen) => textOf(screen.render(context())).join("\n");
const shows = (screen, text) => eventually(() => textIn(screen).includes(text), `« ${text} » (${JSON.stringify(host.notified)})`);
const press = (screen, id) => click(find(screen.render(context()), id));
const shell = async (screen, check) => eventually(() => check(screen.engine.shell), "the shell to move");

test("every section draws", async () => {
  const screen = await open("general");
  screen.layoutUpdate.check = () => {};
  for (const [section, text] of [["general", "Sons d'alerte"], ["appearance", "Thème sombre"], ["keys", "Nouvel onglet"], ["accounts", "Comptes Claude"], ["threads", "Autorisations par défaut"], ["chat", "Outils montrés"], ["review", "Méthode de fusion"], ["terminals", "Shell des nouveaux terminaux"], ["machines", "Injoignable"], ["projects", "Ajouter un projet"], ["worktrees", "Dossier des worktrees"], ["maintenance", "Threads connus"], ["update", "Canal de mise à jour"], ["benni", "Workspaces"], ["about", "0.1.21"], ["archives", "Aucun thread archivé"]]) {
    screen.command(`settings-${section}`, context());
    await shows(screen, text);
  }
});

test("the settings of benni open on the section asked", async () => {
  const screen = await open("benni");
  for (const section of ["workspaces", "wsl"]) {
    press(screen, `open-benni-${section}`);
    assert.equal(host.shared.get("benni.settings.section"), section);
    assert.equal(host.overlays.at(-1).mod, "benni-settings");
  }
});

test("the update section looks for a version by itself, once", async () => {
  const screen = await open("general");
  let looks = 0;
  screen.layoutUpdate.check = (cx) => { looks += 1; screen.layoutUpdate.set({ phase: "current" }, cx); };
  screen.command("settings-update", context());
  screen.command("settings-general", context());
  screen.command("settings-update", context());
  assert.equal(looks, 1);
});

test("a choice for new threads reaches the engine", async () => {
  const screen = await open("threads");
  press(screen, "select-settle");
  press(screen, "menu-list-settle-0");
  await shell(screen, ({ settings }) => settings.settleAfterDays === null);
  press(screen, "select-new-thread-in");
  press(screen, "menu-list-new-thread-in-1");
  await shell(screen, ({ settings }) => settings.newThreadIn === "worktree");
});

test("Herdr's own settings change one key and keep the rest", async () => {
  const file = join(herdrHome, "settings.json");
  writeFileSync(file, '{"zoom":1.1,"telemetry":false}');
  const screen = await open("appearance");
  await eventually(() => screen.herdr.value?.zoom === 1.1, "the file");
  press(screen, "select-appearance");
  press(screen, "menu-list-appearance-2");
  await eventually(() => screen.herdr.value.appearance === "dark", "dark");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { zoom: 1.1, telemetry: false, appearance: "dark" });
  press(screen, "theme-dark-nuit");
  assert.deepEqual(host.ran.at(-1), ["app.theme", { name: "nuit" }], "the theme is the layout's, which Herdr keeps");
});

test("a line of the details card hides and moves", async () => {
  const screen = await open("appearance");
  await shows(screen, "Carte de détails");
  press(screen, "show-tasks");
  await shell(screen, ({ settings }) => settings.details.visible.tasks === false);
  press(screen, "down-environment");
  await shell(screen, ({ settings }) => settings.details.order[1] === "environment");
});

test("a project is renamed, hidden, and given an action", async () => {
  const screen = await open("projects");
  press(screen, `project-${project.id}`);
  screen.fields.projectName.set_value("Mon dépôt");
  press(screen, "save-name");
  const own = ({ projects }) => projects.find(({ id }) => id === project.id);
  await shell(screen, (shell) => own(shell).name === "Mon dépôt");
  press(screen, "project-shown");
  await shell(screen, (shell) => own(shell).hidden);
  screen.fields.scriptName.set_value("Tests");
  screen.fields.scriptCommand.set_value("npm test");
  press(screen, "add-script");
  await shell(screen, (shell) => own(shell).scripts[0]?.command === "npm test");
});

test("an archived thread is found, restored, and deleted only once confirmed", async () => {
  const { id } = await engine.rpc("thread.create", { project: project.id, text: "Bonjour", workspace: { in: "checkout" } });
  await engine.rpc("thread.stop", { id });
  await engine.rpc("thread.mark", { id, archived: true, title: "Vieux thread" });
  const screen = await open("archives");
  await shows(screen, "Vieux thread");
  press(screen, `restore-${id}`);
  await shows(screen, "Aucun thread archivé");
  await engine.rpc("thread.mark", { id, archived: true });
  screen.loadArchives(context());
  await shows(screen, "Vieux thread");
  press(screen, `delete-${id}`);
  await shows(screen, "Supprimer « Vieux thread » ?");
  press(screen, "dialog-confirm");
  await shows(screen, "Aucun thread archivé");
});

test("the search leads to the section and lights the setting", async () => {
  const screen = await open("general");
  screen.search.set_value("effort");
  press(screen, "result-default-effort");
  assert.deepEqual([screen.section, screen.lit, screen.search.value()], ["threads", "default-effort", ""]);
  await shows(screen, "Effort par défaut");
});

test("a choice of this window is kept and read at once; one no view reads is neither shown nor found", async () => {
  const { choosePreference, preference } = await import("../../mods/benni-code/views/settings-preferences.js");
  const { searchSettings } = await import("../../mods/benni-code/views/settings-model.js");
  const { PREFERENCES } = await import("../../mods/benni-code/views/settings-preferences-model.js");
  const screen = await open("terminals");
  press(screen, "endWithThread");
  assert.equal(preference("endWithThread"), false);
  choosePreference("endWithThread", true);
  screen.command("settings-review", context());
  press(screen, "select-mergeMethod");
  press(screen, "menu-list-mergeMethod-2");
  assert.equal(preference("mergeMethod"), "squash");
  choosePreference("mergeMethod", "gone since");
  assert.equal(preference("mergeMethod"), "last", "an option that no longer exists gives the first one back");
  for (const { title, section } of PREFERENCES.filter((one) => !one.acts)) {
    screen.command(`settings-${section}`, context());
    assert.ok(!textIn(screen).includes(title), title);
    assert.ok(!searchSettings(title).some((item) => item.title === title), title);
  }
});

test("where a pull request opens is only asked when the layout can hold it beside the thread", async () => {
  const before = host.layout;
  const screen = await open("review");
  assert.ok(!textIn(screen).includes("Ouvrir une pull request ou une issue"));
  host.layout = { ...before, children: [{ id: "side" }] };
  await turnEnd();
  assert.ok(textIn(screen).includes("Ouvrir une pull request ou une issue"));
  host.layout = before;
});

test("a shortcut is moved in keys.json, takes the place of another, and is turned off", async () => {
  const file = join(herdrHome, "keys.json");
  writeFileSync(file, JSON.stringify({ global: { "cmd-t": "tab.new", "cmd-y": "tab.close" }, terminal: { "cmd-c": "terminal.copy" } }));
  const screen = await open("keys");
  press(screen, "key-change-global-cmd-t");
  screen.keyEditor.field.set_value("CMD-shift");
  assert.ok(textIn(screen).includes("Des noms joints par des tirets"));
  screen.keyEditor.field.set_value("cmd-y");
  press(screen, "key-save");
  await eventually(() => readFileSync(file, "utf8").includes('"cmd-y": "tab.new"'), "the move");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { global: { "cmd-y": "tab.new" }, terminal: { "cmd-c": "terminal.copy" } });
  await eventually(() => screen.keyEditor.edited === null, "the editor to close");
  press(screen, "key-change-global-cmd-t");
  press(screen, "key-off");
  await eventually(() => host.notified.some(({ body }) => body?.includes("pas écrit dans keys.json")), "a shortcut that is not in the file says so");
});

test("what was granted for good in a project is listed and taken back, the rest of Claude's file as it was", async () => {
  const file = join(engine.repository, ".claude", "settings.local.json");
  mkdirSync(join(engine.repository, ".claude"), { recursive: true });
  writeFileSync(file, JSON.stringify({ env: { A: "1" }, permissions: { allow: ["Bash(npm test)", "Bash(ls:*)"], deny: ["Read(.env)"] } }));
  const screen = await open("projects");
  press(screen, `project-${project.id}`);
  await shows(screen, "Bash(npm test)");
  press(screen, "revoke-0");
  await eventually(() => !textIn(screen).includes("Bash(npm test)"), "the rule to leave");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { env: { A: "1" }, permissions: { allow: ["Bash(ls:*)"], deny: ["Read(.env)"] } });
  rmSync(join(engine.repository, ".claude"), { recursive: true });
});

test("an action chooses its moment, and one the repository offers waits for a yes", async () => {
  writeFileSync(join(engine.repository, "t3.json"), JSON.stringify({ scripts: [{ name: "Installer", command: "npm ci", runOnWorktreeCreate: true }] }));
  const screen = await open("projects");
  press(screen, `project-${project.id}`);
  await shows(screen, "Proposées par le dépôt");
  const scripts = ({ projects }) => projects.find(({ id }) => id === project.id).scripts;
  press(screen, "offer-add-0");
  await shell(screen, (shell) => scripts(shell).some(({ name, runAt }) => name === "Installer" && runAt === "worktree"));
  await eventually(() => !textIn(screen).includes("Proposées par le dépôt"), "the offer to leave");
  const { id } = scripts(screen.engine.shell).find(({ name }) => name === "Installer");
  press(screen, `select-moment-${id}`);
  press(screen, `menu-list-moment-${id}-0`);
  await shell(screen, (shell) => scripts(shell).find((one) => one.id === id).runAt === null);
  press(screen, `stops-${id}`);
  await shell(screen, (shell) => scripts(shell).find((one) => one.id === id).stopAtSettle);
  rmSync(join(engine.repository, "t3.json"));
});

test("what the engine does on its own is chosen in the settings", async () => {
  const screen = await open("maintenance");
  press(screen, "keep-awake");
  await shell(screen, ({ settings }) => settings.keepAwake === false);
  press(screen, "select-git-fetch");
  press(screen, "menu-list-git-fetch-2");
  await shell(screen, ({ settings }) => settings.gitFetchMinutes === 15);
  screen.command("settings-threads", context());
  press(screen, "select-compact-idle");
  press(screen, "menu-list-compact-idle-1");
  await shell(screen, ({ settings }) => settings.compactIdleAfterMinutes === 10);
});

test("a project opens its agents' tools, and says which repositories its folder holds", async () => {
  mkdirSync(join(engine.repository, "libs", "deux", ".git"), { recursive: true });
  writeFileSync(join(engine.repository, "libs", "deux", ".git", "HEAD"), "ref: refs/heads/main\n");
  const screen = await open("projects");
  press(screen, `project-${project.id}`);
  const own = ({ projects }) => projects.find(({ id }) => id === project.id);
  assert.equal(own(screen.engine.shell).agentTools, false, "off at first");
  press(screen, "project-agent-tools");
  await shell(screen, (shell) => own(shell).agentTools);
  assert.ok(textIn(screen).includes("en accès complet, non"));
  rmSync(join(engine.repository, "libs"), { recursive: true });
});

test("an MCP server is changed without its values ever coming to the screen", async () => {
  const screen = await open("general");
  const asked = [];
  screen.engine.rpc = async (method, params) => { asked.push([method, params]); return method === "mcp.servers" ? { servers: [{ name: "linear", scope: "local", state: "connected", transport: "stdio", place: "npx", tools: 3, headers: [], env: ["CLE"] }] } : null; };
  screen.command("settings-tools", context());
  await shows(screen, "3 outils");
  press(screen, "mcp-change-linear");
  assert.ok(textIn(screen).includes("CLE="));
  screen.mcp.form.target.set_value("npx serveur");
  press(screen, "mcp-add");
  await eventually(() => asked.some(([method]) => method === "mcp.change"), "the change");
  assert.deepEqual(asked.find(([method]) => method === "mcp.change")[1], { project: project.id, name: "linear", scope: "local", server: { transport: "stdio", command: "npx", args: ["serveur"], env: { CLE: null } } });
});
