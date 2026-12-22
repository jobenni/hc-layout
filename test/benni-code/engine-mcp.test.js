// MCP servers and remembered approvals, through Claude's own commands and files: names come out, values never.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineUnderTest } from "./engine-harness.js";
import { withoutSecrets } from "../../mods/benni-code/engine/claude-config/approvals.js";

const SECRET = "valeur-tres-secrete";
const engine = new EngineUnderTest();
const broken = join(engine.root, "broken");
let project;
const heard = [];
/** Every answer of the engine is kept, to look for a secret in it. */
const ask = async (method, params = {}) => {
  const answer = await engine.post(`/rpc/${method}`, { project, ...params });
  heard.push(JSON.stringify(answer));
  if (!answer.ok) throw new Error(answer.error);
  return answer.result;
};
const servers = async () => (await ask("mcp.servers")).servers;
const named = async (name) => (await servers()).find((server) => server.name === name);
const stored = () => JSON.parse(readFileSync(join(engine.configDir, ".claude.json"), "utf8"));

before(async () => {
  await engine.start({ FAKE_BROKEN: broken });
  project = (await engine.rpc("project.add", { folder: engine.repository })).id;
});
after(() => engine.end());

test("a server is added, listed by names alone, changed without its secret being told, turned off here, removed", async () => {
  await ask("mcp.add", { name: "distant", scope: "user", server: { transport: "http", url: `https://exemple.fr/mcp?cle=${SECRET}`, headers: { Authorization: SECRET } } });
  await ask("mcp.add", { name: "proche", scope: "local", server: { transport: "stdio", command: "/usr/bin/node", args: ["--cle", SECRET], env: { CLE: SECRET } } });
  assert.deepEqual(await servers(), [
    { name: "distant", scope: "user", state: "failed", transport: "http", place: "exemple.fr", tools: null, headers: ["Authorization"], env: [] },
    { name: "proche", scope: "local", state: "connected", transport: "stdio", place: "node", tools: 1, headers: [], env: ["CLE"] },
  ]);
  await assert.rejects(ask("mcp.change", { name: "distant", scope: "user", server: { transport: "http", url: "https://ailleurs.fr/mcp", headers: { Authorization: null } } }), /saisis de nouveau/);
  await ask("mcp.change", { name: "distant", scope: "user", server: { transport: "http", url: "https://exemple.fr/v2", headers: { Authorization: null } } });
  assert.deepEqual(stored().mcpServers.distant, { type: "http", url: "https://exemple.fr/v2", headers: { Authorization: SECRET } });
  await ask("mcp.enable", { name: "proche", enabled: false });
  assert.equal((await named("proche")).state, "disabled");
  await ask("mcp.enable", { name: "proche", enabled: true });
  await ask("mcp.remove", { name: "proche", scope: "local" });
  assert.equal(await named("proche"), undefined);
});

test("a change Claude refuses leaves the server as it was", async () => {
  writeFileSync(broken, "");
  // A thread's Claude leaves at once too while this file is there: only the commands are asked here.
  await assert.rejects(ask("mcp.change", { name: "distant", scope: "user", server: { transport: "http", url: "https://nouvelle.fr/mcp", headers: { Authorization: SECRET } } }), /Claude a refusé/);
  rmSync(broken);
  assert.equal(stored().mcpServers.distant.url, "https://exemple.fr/v2");
});

test("a server the repository brings is told, not started, until the person approves it", async () => {
  writeFileSync(join(engine.repository, ".mcp.json"), JSON.stringify({ mcpServers: { partage: { command: "node", args: [], env: { CLE: SECRET } } } }));
  assert.equal((await named("partage")).state, "unapproved");
  const { args } = engine.claudeCalls().findLast((call) => call.args?.includes("--no-session-persistence"));
  assert.ok(args.some((value) => value.includes('"disabledMcpjsonServers":["partage"]')));
  const file = stored();
  file.projects[engine.repository].enabledMcpjsonServers = ["partage"];
  writeFileSync(join(engine.configDir, ".claude.json"), JSON.stringify(file));
  assert.equal((await named("partage")).state, "connected");
});

test("names that would pass for an option, or for this app's own tools, are refused", async () => {
  const server = { transport: "stdio", command: "node" };
  for (const name of ["--scope", "a b", "benni", ""]) await assert.rejects(ask("mcp.add", { name, scope: "user", server }), /nom/i, name);
  await assert.rejects(ask("mcp.add", { name: "distant", scope: "user", server }), /déjà/);
  await assert.rejects(ask("mcp.add", { name: "x", scope: "user", server: { transport: "http", url: "file:///etc/passwd" } }), /Adresse/);
  await assert.rejects(ask("mcp.servers", { configDir: "/ailleurs" }), /Compte/);
});

test("remembered approvals are listed and revoked one by one, the rest of the file untouched", async () => {
  const real = join(engine.root, "dotfiles-settings.json");
  const settings = { env: { CLE: SECRET }, permissions: { allow: ["Bash(npm test)", `Bash(curl -H "Authorization: Bearer ${SECRET}" *)`], deny: ["Read(.env)"] } };
  writeFileSync(real, JSON.stringify(settings, null, 4), { mode: 0o600 });
  symlinkSync(real, join(engine.configDir, "settings.json"));
  mkdirSync(join(engine.repository, ".claude"));
  writeFileSync(join(engine.repository, ".claude", "settings.local.json"), JSON.stringify({ permissions: { allow: ["mcp__mail__send"] } }));
  const { approvals } = await ask("approval.list");
  assert.deepEqual(approvals.map(({ rule, scope }) => [scope, rule]), [["user", "Bash(npm test)"], ["user", 'Bash(curl -H "Authorization: ••• •••" *)'], ["local", "mcp__mail__send"]]);
  await ask("approval.revoke", { id: approvals[0].id });
  assert.deepEqual(JSON.parse(readFileSync(real, "utf8")), { ...settings, permissions: { ...settings.permissions, allow: [settings.permissions.allow[1]] } });
  assert.match(readFileSync(real, "utf8"), /^\{\n {4}"env"/);
  assert.equal(lstatSync(real).mode & 0o777, 0o600);
  assert.ok(lstatSync(join(engine.configDir, "settings.json")).isSymbolicLink());
  await assert.rejects(ask("approval.revoke", { id: approvals[0].id }), /n'existe plus/);
});

test("a rule hides what looks like a secret and keeps the rest", () => {
  assert.equal(withoutSecrets("Bash(git push origin main:*)"), "Bash(git push origin main:*)");
  assert.equal(withoutSecrets("Bash(GH_TOKEN=abc123 gh pr list)"), "Bash(GH_TOKEN=••• gh pr list)");
  assert.equal(withoutSecrets("WebFetch(domain:docs.exemple.fr)"), "WebFetch(domain:docs.exemple.fr)");
  assert.equal(withoutSecrets("Bash(git clone https://moi:abc@github.com/a/b)"), "Bash(git clone https://•••@github.com/a/b)");
  assert.doesNotMatch(withoutSecrets("Bash(x sk-ant-REDACTED_EXAMPLE_0000)"), /REDACTED/);
});

test("no secret was answered, logged, or put on a command line", () => {
  const log = join(engine.state, "engine.log");
  for (const text of [...heard, engine.stderr, readFileSync(engine.log, "utf8"), existsSync(log) ? readFileSync(log, "utf8") : ""]) assert.ok(!text.includes(SECRET), text.slice(0, 300));
});
