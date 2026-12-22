// Which terminals the panel shows and how the layout holds them. No host call here.

export const TERMINALS_MAX = 4;
export const NODE = "terminals";
const HEAD_NODE = "terminals-head";
const LIVE_NODE = "terminals-live";

/** @typedef {{ shown: string[], direction: "row" | "column" }} Group */
export const EMPTY_GROUP = { shown: [], direction: "row" };

const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "nu"]);
/** Something else than its shell runs in it: ending it loses work. */
export const isBusy = ({ program, state, script }) => state.kind === "running" && (script !== null || !SHELLS.has(program.replace(/^-/, "")));

/**
 * Which terminals to end now that their thread is put away: those started from it, with nothing left running.
 * @param kept address → { thread, startedAt }: what was started from which thread. An address given again later has another start.
 */
export function leftBehind(kept, thread, terminals) {
  return terminals.filter((terminal) => terminal.startedHere && !isBusy(terminal) && kept[terminal.address]?.thread === thread && kept[terminal.address].startedAt === terminal.startedAt);
}

/** What machine.startTerminal runs for the person's own shell, a path of /etc/shells; null: the usual one. */
export const shellCommand = (shell) => (shell && /^\/[\w./-]+$/.test(shell) ? { command: `exec ${shell} -l` } : {});

/** The group once the terminals that are gone left it; the newest one started here when nothing is left. */
export function presentGroup(group, terminals) {
  const own = terminals.filter(({ startedHere }) => startedHere);
  const shown = group.shown.filter((address) => own.some((terminal) => terminal.address === address));
  if (shown.length > 0) return { ...group, shown };
  const newest = own.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return { ...group, shown: newest ? [newest.address] : [] };
}

export const withTerminal = (group, address, direction) => ({ direction, shown: [...group.shown.filter((one) => one !== address), address].slice(-TERMINALS_MAX) });

const liveBlock = (address, index) => ({ id: `${LIVE_NODE}-${index}`, type: "block", content: { terminal: address } });

function liveNode({ shown, direction }) {
  if (shown.length === 1) return { ...liveBlock(shown[0], 0), id: LIVE_NODE };
  return { id: LIVE_NODE, type: direction, divider: { width: 1, color: "border", hover: "accent" }, children: shown.map(liveBlock) };
}

const isTerminalsNode = (node) => node.id === NODE;
const mapNode = (node, change) => (isTerminalsNode(node) ? change(node) : node.children ? { ...node, children: node.children.map((child) => mapNode(child, change)) } : node);
export const findNode = (node, id) => (node.id === id ? node : (node.children ?? []).map((child) => findNode(child, id)).find(Boolean) ?? null);

/** The layout with the group's terminals under this view: its block becomes a column whose head it is. */
export function layoutWith(layout, group, headHeight) {
  return mapNode(layout, (node) => {
    const { size: _size, id: _id, ...head } = node.type === "block" ? node : findNode(node, HEAD_NODE);
    const isEmpty = group.shown.length === 0;
    return { id: NODE, type: "column", resizable: false, children: [{ ...head, id: HEAD_NODE, ...(isEmpty ? {} : { size: { px: headHeight } }) }, ...(isEmpty ? [] : [liveNode(group)])] };
  });
}

/** What the layout holds now. */
export function groupIn(layout) {
  const live = findNode(layout, LIVE_NODE);
  if (!live) return EMPTY_GROUP;
  if (live.type === "block") return { shown: [live.content.terminal], direction: "row" };
  return { shown: live.children.map(({ content }) => content.terminal), direction: live.type };
}

export const isSameGroup = (a, b) => a.shown.join() === b.shown.join() && (a.shown.length < 2 || a.direction === b.direction);

/** The selected cells of terminal rows as text: `rows` start at row `from`, both ends of the selection included. */
export function selectedText(rows, from, { start, end }) {
  const [first, last] = start.row < end.row || (start.row === end.row && start.col <= end.col) ? [start, end] : [end, start];
  let text = "";
  for (let row = first.row; row <= last.row; row += 1) {
    const { cells, wrapped } = rows[row - from] ?? { cells: [], wrapped: false };
    let column = 0;
    let line = "";
    for (const cell of cells) {
      const isInside = (row > first.row || column >= first.col) && (row < last.row || column <= last.col);
      if (isInside) line += cell.text === "" ? " " : cell.text;
      column += cell.wide ? 2 : 1;
    }
    text += wrapped ? line : `${line.trimEnd()}${row < last.row ? "\n" : ""}`;
  }
  return text.trimEnd();
}
