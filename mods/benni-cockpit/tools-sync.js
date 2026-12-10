// The Cockpit's tools (the SessionStart hook and deleg) run from <appdir>/benni/bin/ on every machine,
// where a mod update never removes them (the installers replace the mod's folder): each is copied
// there from the mod's tools/ when it differs, with a compare-and-swap write.

import { readTextFile, appHome } from "herdr";
import { readMachineFiles, writeMachineFile } from "./machine-files.js";
import { HOOK_FILE } from "./hook-settings.js";

const DELEG_FILE = "deleg.py";
const TOOL_FILES = [HOOK_FILE, DELEG_FILE];
const toolPathIn = (file) => `benni/bin/${file}`;

/** Brings `machine`'s benni/bin/ up to date (null: this computer); throws when it can't. */
export async function syncTools(machine) {
  const theirs = await readMachineFiles(machine, TOOL_FILES.map(toolPathIn));
  for (const file of TOOL_FILES) {
    const mine = await readTextFile(`${appHome()}/mods/benni-cockpit/tools/${file}`);
    if (mine === null) throw new Error(`${file} manque dans le mod benni-cockpit`);
    if (theirs[toolPathIn(file)] !== mine) await writeMachineFile(machine, toolPathIn(file), mine, theirs[toolPathIn(file)]);
  }
}
