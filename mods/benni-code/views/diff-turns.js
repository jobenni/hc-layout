// The turns of a conversation that changed files, from what is loaded of it. No host call here.

/** @returns {{ turn: string, at: string, files: number, asked: string }[]} newest first; `asked`: the message that started it. */
export function turnsWithChanges(items) {
  const turns = new Map();
  for (const item of items) {
    const known = turns.get(item.turn) ?? { turn: item.turn, at: item.at, paths: new Set(), asked: "" };
    turns.set(item.turn, known);
    known.at = item.at;
    if (item.kind === "user" && known.asked === "") known.asked = item.text.trim().split("\n")[0];
    if (item.kind === "tool" && item.diff && item.status === "done") known.paths.add(item.diff.path);
  }
  return [...turns.values()].filter(({ paths }) => paths.size > 0).map(({ paths, ...turn }) => ({ ...turn, files: paths.size })).reverse();
}
