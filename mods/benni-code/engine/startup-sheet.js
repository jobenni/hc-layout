// What Claude would run or obey in a folder, for the person who decides whether to trust it (TrustSheet in
// protocol.d.ts). Commands are shown whole; of an environment, only the names.

import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { clipped } from "./approval-text.js";
import { serversBroughtBy, settingsBroughtBy } from "./claude-config/config-files.js";
import { importedNames } from "./startup-files.js";

const BYTES_MAX = 1024 * 1024;
const LISTED_MAX = 200;
const IMPORTS_DEEP = 5;
const INSTRUCTIONS = ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", join(".claude", "CLAUDE.md")];
/** Shown by what they hold rather than by their names. */
const SHOWN_WHOLE = /^(settings(\.local)?\.json|CLAUDE\.md)$/i;
const RUNS_A_COMMAND = /(Helper|Refresh|Export)$/;

const listOf = (value) => (Array.isArray(value) ? value : []);
const objectOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const shownText = (value) => clipped(typeof value === "string" ? value : JSON.stringify(value) ?? "").value;
const commandLine = ({ command, args }) => shownText([command, ...listOf(args)].join(" "));

/** Text of a file; null when there is none. Throws when it is there and cannot be read whole. */
async function textOf(path) {
  const facts = await stat(path).catch((error) => { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; });
  if (!facts) return null;
  if (!facts.isFile() || facts.size > BYTES_MAX) throw new Error("illisible");
  return readFile(path, "utf8");
}

const hooksOf = (settings, file) => Object.entries(objectOf(settings.hooks)).flatMap(([event, groups]) => listOf(groups).flatMap((group) => listOf(objectOf(group).hooks).map((hook) => ({
  event, matcher: shownText(objectOf(group).matcher ?? ""), command: hook?.command ? commandLine(hook) : shownText(hook), file,
}))));

const helpersOf = (settings, file) => Object.entries(settings).flatMap(([setting, value]) => {
  const command = typeof value === "string" && RUNS_A_COMMAND.test(setting) ? value : objectOf(value).command;
  return command ? [{ setting, command: shownText(command), file }] : [];
});

function permissionsOf({ permissions }, file) {
  const { allow, ask, deny, additionalDirectories, defaultMode } = objectOf(permissions);
  const lines = (effect, rules) => listOf(rules).map((rule) => ({ effect, rule: shownText(rule), file }));
  return [...lines("allow", allow), ...lines("ask", ask), ...lines("deny", deny), ...lines("directory", additionalDirectories), ...lines("mode", defaultMode ? [defaultMode] : [])];
}

async function filesUnder(folder, leftOut = []) {
  const entries = (await readdir(folder, { withFileTypes: true }).catch(() => [])).filter(({ name }) => !leftOut.includes(name));
  const deeper = await Promise.all(entries.map((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name)) : [join(folder, entry.name)])));
  return deeper.flat();
}

/** Every instruction file read at start, with those they import. */
async function instructionFiles(above, unreadable) {
  const rules = await Promise.all(above.map((folder) => filesUnder(join(folder, ".claude", "rules"))));
  let next = [...above.flatMap((folder) => INSTRUCTIONS.map((name) => join(folder, name))), ...rules.flat().filter((path) => path.endsWith(".md"))];
  const found = new Set();
  const seen = new Set(next);
  for (let depth = 0; depth <= IMPORTS_DEEP && next.length > 0; depth += 1) {
    const imported = await Promise.all(next.map(async (path) => {
      try {
        const text = await textOf(path);
        if (text === null) return [];
        found.add(path);
        return importedNames(text).map((name) => resolve(dirname(path), name.replace(/^~(?=\/)/, homedir())));
      } catch {
        // An import may only look like one, or name a folder.
        if (depth === 0) unreadable.add(path);
        return [];
      }
    }));
    next = [...new Set(imported.flat())].filter((path) => !seen.has(path));
    next.forEach((path) => seen.add(path));
  }
  return [...found].sort();
}

const firstOnes = (list) => (list.length <= LISTED_MAX ? list : [...list.slice(0, LISTED_MAX), `… et ${list.length - LISTED_MAX} de plus`]);

/** at: of claudeFolderOf; heldBack: names of the `.mcp.json` servers that would still need a yes of their own. */
export async function startupSheet(at, heldBack) {
  const base = at.top ?? at.folder;
  const nameOf = (path) => (path.startsWith(`${base}/`) ? relative(base, path) : path);
  const unreadable = new Set();
  const settings = await Promise.all(settingsBroughtBy(at).map(async (path) => {
    try {
      return [objectOf(JSON.parse(await textOf(path) ?? "{}")), nameOf(path)];
    } catch {
      unreadable.add(path);
      return [{}, nameOf(path)];
    }
  }));
  const servers = await serversBroughtBy(at).catch((error) => { unreadable.add(error.path); return []; });
  const instructions = await instructionFiles(at.above, unreadable);
  const settingsFolder = join(at.folder, ".claude");
  const others = (await filesUnder(settingsFolder, ["worktrees"])).filter((path) => !SHOWN_WHOLE.test(relative(settingsFolder, path)) && !instructions.includes(path));
  const from = (read) => settings.flatMap(([value, file]) => read(value, file));
  return {
    hooks: from(hooksOf), helpers: from(helpersOf), permissions: from(permissionsOf),
    servers: servers.map(({ name, definition, file }) => ({
      name, command: definition.command ? commandLine(definition) : shownText(definition.url ?? ""), env: Object.keys(objectOf(definition.env)), needsApproval: heldBack.has(name), file: nameOf(file),
    })),
    env: [...new Set(settings.flatMap(([{ env }]) => Object.keys(objectOf(env))))],
    plugins: [...new Set(settings.flatMap(([{ enabledPlugins }]) => Object.entries(objectOf(enabledPlugins)).filter(([, isOn]) => isOn).map(([name]) => name)))],
    instructions: firstOnes(instructions.map(nameOf)), others: firstOnes(others.map(nameOf)), unreadable: await existing([...unreadable].sort(), nameOf),
  };
}

const existing = async (paths, nameOf) => (await Promise.all(paths.map((path) => realpath(path).then(() => [nameOf(path)], (error) => (error.code === "ENOENT" ? [] : [nameOf(path)]))))).flat();
