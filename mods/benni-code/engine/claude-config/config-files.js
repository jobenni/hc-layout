// Claude Code's own configuration files, read for what the engine shows of them. They hold secrets: nothing
// read here may be logged or answered as it is.

import { join } from "node:path";
import { readJson } from "../files.js";
import { claudeFolderOf } from "./claude-folder.js";

const readable = (path) => readJson(path, {}).then((value) => value ?? {}, () => { throw Object.assign(new Error(`Fichier illisible : ${path}`), { path }); });
/** One spelling for a path, whether its accents were recorded composed or not. */
export const sameSpelling = (path) => path.normalize("NFC");

export const settingsFiles = ({ folder, configDir }) => ({
  user: join(configDir, "settings.json"), project: join(folder, ".claude", "settings.json"), local: join(folder, ".claude", "settings.local.json"),
});

/** The settings a folder brings. In a worktree, Claude also obeys the personal ones of the main checkout. */
export const settingsBroughtBy = ({ folder, main }) => [
  join(folder, ".claude", "settings.json"), join(folder, ".claude", "settings.local.json"), ...(main ? [join(main, ".claude", "settings.local.json")] : []),
];

const projectsOf = async (configDir) => Object.entries((await readable(join(configDir, ".claude.json"))).projects ?? {});

/** The folders whose trust question the person answered yes to in Claude Code, for this login. */
export async function foldersTrustedInClaude(configDir) {
  return new Set((await projectsOf(configDir)).filter(([, entry]) => entry?.hasTrustDialogAccepted === true).map(([folder]) => sameSpelling(folder)));
}

/** What Claude keeps of this project for this login: under its checkout's folder, the main one for a worktree. */
async function projectEntries({ folder, top, main }, configDir) {
  const names = new Set([folder, top, main].filter(Boolean).map(sameSpelling));
  return (await projectsOf(configDir)).filter(([name]) => names.has(sameSpelling(name))).map(([, entry]) => entry ?? {});
}

/** Scope → name → definition, secrets included. */
export async function serverDefinitions({ folder, configDir }) {
  const [{ mcpServers: user = {} }, entries, shared] = await Promise.all([
    readable(join(configDir, ".claude.json")), claudeFolderOf(folder).then((at) => projectEntries(at, configDir)), readable(join(folder, ".mcp.json")),
  ]);
  return { user, local: Object.assign({}, ...entries.map(({ mcpServers }) => mcpServers)), project: shared.mcpServers ?? {} };
}

/** The servers `.mcp.json` files bring, here or in any folder above: → [{ name, definition, file }]. */
export async function serversBroughtBy({ above }) {
  const files = await Promise.all(above.map(async (folder) => {
    const file = join(folder, ".mcp.json");
    return Object.entries((await readable(file)).mcpServers ?? {}).map(([name, definition]) => ({ name, definition: definition ?? {}, file }));
  }));
  return files.flat();
}

/**
 * Those of them that must not start: → [{ name, state }], "disabled" when the person or the repository says no,
 * "unapproved" when nobody said yes. approvedHere: the names approved in this app. at: of claudeFolderOf.
 */
export async function serversHeldBack(at, configDir, approvedHere) {
  const [brought, entries, ...settings] = await Promise.all([serversBroughtBy(at), projectEntries(at, configDir), ...[join(configDir, "settings.json"), ...settingsBroughtBy(at)].map(readable)]);
  const said = [...entries, ...settings];
  const isAllApproved = settings.some(({ enableAllProjectMcpServers }) => enableAllProjectMcpServers === true);
  const enabled = new Set([...approvedHere, ...said.flatMap(({ enabledMcpjsonServers }) => enabledMcpjsonServers ?? [])]);
  const disabled = new Set(said.flatMap(({ disabledMcpjsonServers }) => disabledMcpjsonServers ?? []));
  const names = [...new Set(brought.map(({ name }) => name))];
  return names.flatMap((name) => (disabled.has(name) ? [{ name, state: "disabled" }] : isAllApproved || enabled.has(name) ? [] : [{ name, state: "unapproved" }]));
}
