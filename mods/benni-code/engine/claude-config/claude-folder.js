// A folder as Claude Code sees it when it starts there (checked on 2.1.354): the folders above it, whose
// `.mcp.json` it reads too, the git checkout around it, and for a worktree the main checkout it belongs to.

import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { run } from "../run.js";
import { parseWorktrees } from "../worktrees.js";

/** The folder itself first, then each one above it. */
export function foldersAbove(folder) {
  const above = [folder];
  while (dirname(above.at(-1)) !== above.at(-1)) above.push(dirname(above.at(-1)));
  return above;
}

async function gitCheckoutAround(folders) {
  for (const folder of folders) {
    const mark = await lstat(join(folder, ".git")).catch(() => null);
    if (mark) return { top: folder, isMain: mark.isDirectory() };
  }
  return { top: null, isMain: true };
}

/** Null unless the main checkout knows this worktree too: a `.git` file may name any repository. */
async function mainCheckoutOf(top) {
  try {
    const common = (await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: top })).trim();
    if (basename(common) !== ".git") return null;
    const main = await realpath(dirname(common));
    const worktrees = parseWorktrees(await run("git", ["worktree", "list", "--porcelain", "-z"], { cwd: main }));
    const known = await Promise.all(worktrees.map(({ folder }) => realpath(folder).catch(() => null)));
    return main !== top && known.includes(top) ? main : null;
  } catch {
    return null;
  }
}

/** → { folder, above, top, main }: links resolved; top: its git checkout or null; main: set for a worktree only. */
export async function claudeFolderOf(folder) {
  const real = await realpath(folder);
  const above = foldersAbove(real);
  const { top, isMain } = await gitCheckoutAround(above);
  return { folder: real, above, top, main: isMain ? null : await mainCheckoutOf(top) };
}
