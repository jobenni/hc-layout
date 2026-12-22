// The MCP servers of a project for one login (protocol/mcp.d.ts), changed by Claude Code's own commands.
// What those commands and their errors print may repeat a secret: it is dropped, never told nor logged.

import { spawn } from "node:child_process";
import { basename } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { SERVER_NAME } from "../agent-tools/definitions.js";
import { oneOf } from "../checked.js";
import { CLAUDE_PROGRAM, Claude } from "../claude.js";
import { claudeFolderOf } from "./claude-folder.js";
import { serverDefinitions, serversBroughtBy } from "./config-files.js";

const SCOPES = ["user", "local", "project"];
const STATES = { connected: "connected", failed: "failed", "needs-auth": "needs-sign-in", disabled: "disabled", pending: "pending" };
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
const STARTING_MS = Number(process.env.BENNI_ENGINE_MCP_MS ?? 12000);
const ASKED_AGAIN_MS = 300;
const COMMAND_MS = 30000;

const isText = (value) => typeof value === "string" && value.trim() !== "";
const hostOf = (url) => (URL.canParse(url) ? new URL(url).host : "");

function shown({ name, status, scope, tools, config = {} }) {
  const transport = config.url ? (config.type === "sse" ? "sse" : "http") : config.command ? "stdio" : "other";
  return {
    name, scope: SCOPES.includes(scope) ? scope : "other", state: STATES[status] ?? "failed", transport,
    place: config.url ? hostOf(config.url) : config.command ? basename(config.command) : "",
    tools: status === "connected" && Array.isArray(tools) ? tools.length : null, headers: Object.keys(config.headers ?? {}), env: Object.keys(config.env ?? {}),
  };
}

/** A definition from a view, as Claude's files write it. kept: the present one, for the values left null. */
export function definitionOf({ transport, command, args = [], env = {}, url, headers = {} }, kept = {}) {
  oneOf(transport, ["stdio", "http", "sse"], "Transport");
  const valuesOf = (given, present = {}) => Object.fromEntries(Object.entries(given).map(([name, value]) => {
    const known = value ?? present[name];
    if (typeof known !== "string") throw new Error(`Il manque la valeur de ${name}`);
    return [name, known];
  }));
  if (transport === "stdio") {
    if (!isText(command)) throw new Error("La commande manque");
    if (!Array.isArray(args) || !args.every((argument) => typeof argument === "string")) throw new Error("Arguments illisibles");
    return { type: "stdio", command, args, env: valuesOf(env, kept.env) };
  }
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Error("Adresse illisible : elle commence par https://");
  const isSameHost = hostOf(kept.url) === hostOf(url);
  if (!isSameHost && Object.values(headers).includes(null)) throw new Error("L'adresse change de serveur : saisis de nouveau ses en-têtes, ils ne lui sont pas envoyés d'office");
  return { type: transport, url, headers: valuesOf(headers, kept.headers) };
}

/** Runs `claude mcp …`. Its environment stays whole: inside an agent's session, Claude refuses to add a server nobody sees. */
function claudeMcp(args, { folder, configDir }, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_PROGRAM, ["mcp", ...args], { cwd: folder, env: { ...process.env, CLAUDE_CONFIG_DIR: configDir }, stdio: ["pipe", "ignore", "ignore"], timeout: COMMAND_MS });
    child.stdin.on("error", () => {});
    child.once("error", () => reject(new Error("Claude n'a pas pu être lancé")));
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`Claude a refusé ce changement (code ${code})`))));
    child.stdin.end(input);
  });
}

const add = (place, scope, name, definition) => claudeMcp(["add-json", "--scope", scope, name, "-"], place, JSON.stringify(definition));
const remove = (place, scope, name) => claudeMcp(["remove", "--scope", scope, name], place);

/** place, here and below: a TrustedPlace. Its own servers held back are told, not started. */
export async function listServers(place) {
  const brought = await serversBroughtBy(await claudeFolderOf(place.folder));
  const known = await withClaude(place, settledStatus);
  const waiting = place.heldBack.filter(({ name }) => !known.some((server) => server.name === name)).map(({ name, state }) => ({ ...shown({ name, scope: "project", config: brought.find((server) => server.name === name).definition }), state }));
  return [...known.map(shown), ...waiting].filter(({ name }) => name !== SERVER_NAME).sort((one, other) => one.name.localeCompare(other.name));
}

async function withClaude(place, work) {
  const claude = new Claude({ place, permissionMode: "default", silent: true });
  try {
    await claude.control({ subtype: "initialize", hooks: {} });
    return await work(claude);
  } catch {
    throw new Error("Claude n'a pas pu lire ses serveurs MCP");
  } finally {
    claude.stop();
  }
}

async function settledStatus(claude) {
  const until = Date.now() + STARTING_MS;
  for (;;) {
    const { mcpServers } = await claude.control({ subtype: "mcp_status" });
    if (!mcpServers.some(({ status }) => status === "pending") || Date.now() > until) return mcpServers;
    await pause(ASKED_AGAIN_MS);
  }
}

function checkedName(name) {
  if (!NAME.test(name ?? "")) throw new Error("Nom de serveur : lettres, chiffres, - et _ seulement");
  if (name === SERVER_NAME) throw new Error(`« ${SERVER_NAME} » est le nom des outils de cette application`);
}

export async function addServer(place, { name, scope, server }) {
  checkedName(name);
  oneOf(scope, SCOPES, "Portée");
  if ((await serverDefinitions(place))[scope][name]) throw new Error("Un serveur porte déjà ce nom");
  await add(place, scope, name, definitionOf(server));
}

async function presentServer(place, { name, scope }) {
  oneOf(scope, SCOPES, "Portée");
  const present = (await serverDefinitions(place))[scope][name];
  if (!NAME.test(name ?? "") || !present) throw new Error("Ce serveur n'existe plus");
  return present;
}

export async function changeServer(place, { name, scope, server }) {
  const present = await presentServer(place, { name, scope });
  const next = definitionOf(server, present);
  await remove(place, scope, name);
  try {
    await add(place, scope, name, next);
  } catch (error) {
    await add(place, scope, name, present).catch(() => { throw new Error(`${error.message}, et l'ancien réglage n'a pas pu être remis : ajoute de nouveau ce serveur`); });
    throw error;
  }
}

export async function removeServer(place, { name, scope }) {
  await presentServer(place, { name, scope });
  await remove(place, scope, name);
}

/** running: the project's Claudes at work or idle; without one, another is started to note the choice. */
export async function enableServer(place, { name, enabled }, running) {
  const toggle = (claude) => claude.control({ subtype: "mcp_toggle", serverName: name, enabled });
  const done = await Promise.allSettled(running.map(toggle));
  if (done.some(({ status }) => status === "fulfilled")) return;
  await withClaude(place, toggle);
}
