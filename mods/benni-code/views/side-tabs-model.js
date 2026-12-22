// The panel's own tabs of a thread, beside the fixed views: a pull request, an issue, another conversation, what is
// linked, the local servers. Each thread keeps its own. No host call here.

/**
 * @typedef {{ id: string, label: string, icon: string } & (
 *   | { kind: "pull" | "issue", project: string, number: number, title: string, url: string, repository: string, host: "github" | "azure", state: string }
 *   | { kind: "thread", thread: string }
 *   | { kind: "linked" | "servers" }
 * )} SideTab
 * @typedef {{ tabs: SideTab[], active: string | null }} SideTabs
 */

export const NO_TABS = { tabs: [], active: null };
const PLACES_KEPT = 40;
const TABS_MAX = 12;

const FORGE_WORDS = { pull: { word: "PR", icon: "git-pull-request" }, issue: { word: "Issue", icon: "circle-dot" } };

/** A pull request or an issue as a tab; `item` needs its project and number, the rest shows while it loads. */
export function forgeTab(kind, { project, number, title = null, url = "", repository = "", host = "github", state = "open" }) {
  const { word, icon } = FORGE_WORDS[kind];
  return { kind, id: `${kind}:${project}/${number}`, label: `${word} #${number}`, icon, project, number, title: title ?? `${word} #${number}`, url, repository, host, state };
}
export const threadTab = ({ id, title }) => ({ kind: "thread", id: `thread:${id}`, thread: id, label: title, icon: "messages-square" });
export const LINKED_TAB = { kind: "linked", id: "linked", label: "Éléments liés", icon: "link" };
export const SERVERS_TAB = { kind: "servers", id: "servers", label: "Serveurs", icon: "globe" };

/** Opens a tab, or shows the one already there; the oldest leaves when there are too many. */
export function withTab({ tabs }, tab) {
  const isThere = tabs.some(({ id }) => id === tab.id);
  return { tabs: isThere ? tabs.map((one) => (one.id === tab.id ? { ...one, ...tab, label: one.label } : one)) : [...tabs, tab].slice(-TABS_MAX), active: tab.id };
}

/** Without the tabs `isClosed` names; the one shown gives its place to its right neighbor, else its left one. */
export function withoutTabs({ tabs, active }, isClosed) {
  const left = tabs.filter((tab) => !isClosed(tab));
  if (left.some(({ id }) => id === active)) return { tabs: left, active };
  const at = tabs.findIndex(({ id }) => id === active);
  const next = tabs.slice(at + 1).find((tab) => !isClosed(tab)) ?? tabs.slice(0, Math.max(0, at)).findLast((tab) => !isClosed(tab)) ?? null;
  return { tabs: left, active: next?.id ?? null };
}

export const relabeled = ({ tabs, active }, id, label) => ({ active, tabs: tabs.map((tab) => (tab.id === id && label.trim() ? { ...tab, label: label.trim() } : tab)) });

/** `id` one place left (-1) or right (1); the same tabs at either end. */
export function shifted(state, id, by) {
  const at = state.tabs.findIndex((tab) => tab.id === id);
  if (at < 0 || !state.tabs[at + by]) return state;
  const tabs = state.tabs.toSpliced(at, 1);
  return { ...state, tabs: tabs.toSpliced(at + by, 0, state.tabs[at]) };
}

/** Every thread's tabs with those of `place` changed; the places left longest ago are forgotten. */
export function keptTabs(all, place, tabs) {
  const { [place]: _before, ...others } = all;
  const kept = Object.entries({ ...others, ...(tabs.tabs.length > 0 ? { [place]: tabs } : {}) });
  return Object.fromEntries(kept.slice(-PLACES_KEPT));
}

/**
 * What a menu entry closes, among the tabs of the strip in their order: { fixed, side } ids.
 * `ids` are the strip's: a fixed view's own, a side tab's.
 */
export function closedBy(which, strip, id) {
  const at = strip.findIndex((tab) => tab.id === id);
  const gone = { one: strip.slice(at, at + 1), others: strip.filter((_tab, index) => index !== at), right: strip.slice(at + 1), all: strip }[which];
  return { fixed: gone.filter(({ isSide }) => !isSide).map((tab) => tab.id), side: gone.filter(({ isSide }) => isSide).map((tab) => tab.id) };
}

/** The tab to show once those of `gone` closed: `shown` when it stays, else its right neighbor, else its left one, else null. */
export function tabLeft(strip, gone, shown) {
  const at = Math.max(0, strip.findIndex(({ id }) => id === shown));
  const stays = ({ id }) => !gone.includes(id);
  return strip.slice(at).find(stays) ?? strip.slice(0, at).findLast(stays) ?? null;
}
