// The details card's blocks: their order, which show, and how neighbors share a section. No host call here.
// Ids are stored in settings.details, so never rename one.

export const DETAILS_BLOCKS = [
  { id: "environment", group: "workspace", label: "Environnement", icon: "monitor", shown: true },
  { id: "workspace", group: "workspace", label: "Checkout ou worktree", icon: "folder-git-2", shown: true },
  { id: "openIn", group: "workspace", label: "Ouvrir dans l'éditeur", icon: "code", shown: true },
  { id: "scripts", group: "workspace", label: "Scripts du projet", icon: "play", shown: true },
  { id: "branch", group: "versionControl", label: "Branche et pull request", icon: "git-branch", shown: true },
  { id: "changes", group: "versionControl", label: "Modifications", icon: "file-diff", shown: true },
  { id: "git", group: "versionControl", label: "Actions git", icon: "cloud-upload", shown: false },
  { id: "repositories", group: "versionControl", label: "Dépôts", icon: "book-open", shown: true },
  { id: "servers", group: null, label: "Serveurs", icon: "server", shown: true },
  { id: "automations", group: null, label: "Tâches planifiées", icon: "calendar-clock", shown: true },
  { id: "relationships", group: null, label: "Lignée et discussions annexes", icon: "git-fork", shown: true },
  { id: "background", group: null, label: "Travail de fond", icon: "terminal", shown: true },
  { id: "tasks", group: null, label: "Tâches de l'agent", icon: "list-todo", shown: true },
  { id: "usage", group: null, label: "Limites d'usage", icon: "gauge", shown: true },
  { id: "context", group: null, label: "Fenêtre de contexte", icon: "layers", shown: true },
  { id: "session", group: null, label: "Session", icon: "info", shown: true },
  { id: "machineLoad", group: null, label: "Charge de la machine", icon: "cpu", shown: false },
];
/** What the card keeps open of the pull request: its checks. */
export const PULL = "pull";
/** Its session block open: what the whole thread used is then read. */
export const SESSION = "session";

const DEFAULT_ORDER = DETAILS_BLOCKS.map((block) => block.id);

/** Saved order first; a block it never mentions, such as one added later, keeps its default neighbor. */
export function blockOrder(saved) {
  const order = [...new Set(saved.filter((id) => DEFAULT_ORDER.includes(id)))];
  DEFAULT_ORDER.forEach((id, index) => {
    if (order.includes(id)) return;
    order.splice(index === 0 ? 0 : order.indexOf(DEFAULT_ORDER[index - 1]) + 1, 0, id);
  });
  return order;
}

export const isShown = (block, visible) => visible[block.id] ?? block.shown;

/** The order once `id` moved by one place among the blocks shown (-1 up, 1 down); null when it cannot. */
export function movedBlock(details, id, by) {
  const order = blockOrder(details.order);
  const shown = order.filter((one) => isShown(DETAILS_BLOCKS.find((block) => block.id === one), details.visible));
  const neighbor = shown[shown.indexOf(id) + by];
  if (!neighbor) return null;
  const rest = order.filter((one) => one !== id);
  rest.splice(rest.indexOf(neighbor) + (by > 0 ? 1 : 0), 0, id);
  return rest;
}

/** The order once `id` was dropped above or below `target`, another block of the card. */
export function placedBlock(details, id, target, side) {
  const rest = blockOrder(details.order).filter((one) => one !== id);
  rest.splice(rest.indexOf(target) + (side === "below" ? 1 : 0), 0, id);
  return rest;
}

/** A dense card is this much shorter than a roomy one. */
const DENSE_GAIN = 1.25;

/** Whether the card should be dense, from the height of its content now and the room it has. */
export function wantsDense({ dense, content, tallest }) {
  return (dense ? content * DENSE_GAIN : content) > tallest;
}

const BRANCHES_SHOWN = 60;

/** The branches that hold `query`, local ones first, then an entry to create it when no branch has that name. */
export function branchChoices(branches, query) {
  const wanted = query.trim();
  const local = new Set(branches.filter((one) => !one.remote).map((one) => one.name));
  const found = branches.filter((one) => one.name.toLowerCase().includes(wanted.toLowerCase()) && !(one.remote && local.has(one.name.replace(/^[^/]+\//, ""))))
    .sort((a, b) => Number(b.current) - Number(a.current) || Number(a.remote) - Number(b.remote)).slice(0, BRANCHES_SHOWN)
    .map((one) => ({ name: one.name, current: one.current, remote: one.remote, isNew: false, takenBy: one.current ? null : one.worktree }));
  const isFree = wanted !== "" && !/\s/.test(wanted) && !branches.some((one) => one.name === wanted);
  return isFree ? [...found, { name: wanted, current: false, remote: false, isNew: true, takenBy: null }] : found;
}

/** The blocks that have something to show, neighbors of one group together: one section each. */
export function detailSections(details, hasContent) {
  const sections = [];
  for (const id of blockOrder(details.order)) {
    const block = DETAILS_BLOCKS.find((one) => one.id === id);
    if (!isShown(block, details.visible) || !hasContent(id)) continue;
    const last = sections.at(-1);
    if (last && block.group !== null && last.group === block.group) last.blocks.push(id);
    else sections.push({ group: block.group, blocks: [id] });
  }
  return sections;
}

/** The context's parts from the largest, free room last, each with its share of the window. */
export function contextParts(context) {
  return [...context.categories].filter((part) => part.tokens > 0)
    .sort((a, b) => (a.kind === "free") - (b.kind === "free") || b.tokens - a.tokens)
    .map((part) => ({ ...part, percent: (part.tokens / context.maxTokens) * 100 }));
}

/** The share of what was read that came from the cache, in %; null before anything was. */
export function cacheShare({ inputTokens, cacheReadTokens }) {
  const read = inputTokens + cacheReadTokens;
  return read === 0 ? null : Math.round((cacheReadTokens / read) * 100);
}

/** The scheduled tasks that write to this thread or started it, then the others of its project. */
export function automationsOf(tasks, { id, project }) {
  const isOwn = ({ target, lastRun }) => (target?.in === "thread" && target.thread === id) || (lastRun?.state.kind === "started" && lastRun.state.thread === id);
  return { own: tasks.filter(isOwn), others: tasks.filter((task) => task.project === project && !isOwn(task)) };
}

export const usageTone = (percent) => (percent >= 90 ? "error" : percent >= 80 ? "warning" : null);

/** The threads around one: where it comes from, and those that come from it. */
export function relationships(threads, thread) {
  return { parent: threads.find((one) => one.id === thread.parent) ?? null, children: threads.filter((one) => one.parent === thread.id && !one.archivedAt) };
}

/** The one thing to do next with the branch, as the git row offers it; null when all is sent. */
export function nextGitAction(status, pullRequest) {
  if (!status.branch) return null;
  if (status.files.length > 0) return { id: "commit", label: "Commiter et pousser", icon: "git-commit-horizontal" };
  if (status.ahead > 0 || status.upstream === null) return { id: "push", label: status.ahead > 0 ? `Pousser ${status.ahead} commit${status.ahead > 1 ? "s" : ""}` : "Publier la branche", icon: "cloud-upload" };
  if (pullRequest === null) return { id: "pullRequest", label: "Créer une pull request", icon: "git-pull-request" };
  return null;
}
