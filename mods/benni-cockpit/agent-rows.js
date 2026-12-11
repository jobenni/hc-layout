// What one row of the Agents section says: its title, second line, times, and the header's
// sentence. agent: an agents() entry. Plain values in and out.

import { summaryOf } from "./agent-order.js";

/** Panel widths (px at zoom 1) under which the header keeps only who waits, and rows drop elapsed times. */
export const BREAKPOINTS = { fullSummary: 340, elapsed: 300 };

// Drops what an agent puts before its terminal title (a status glyph, a spinner, Codex's "[ ! ] "),
// as the shipped agents mod's clean() does (repeated from ~/.config/herdr-app/mods/agents/main.js).
const cleanTerminalTitle = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function tellingTerminalTitle(agent) {
  const cleaned = cleanTerminalTitle(agent.title);
  const looksLikePath = /^[~/]|^[A-Za-z]:\\/.test((agent.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const program = agent.program ?? {};
  const telling = cleaned && cleaned !== agent.address && cleaned !== program.name && !looksLikePath && !cleaned.includes("@") && cleaned.toLowerCase() !== program.key;
  return telling ? cleaned : null;
}

/**
 * The Claude session's name (claude-sessions.js), else what Herdr knows: the tab's name when
 * someone named it, the terminal's title, the program.
 */
export function rowTitle(agent, tabNamed, sessionName = null) {
  return sessionName || (tabNamed && agent.tab_name) || tellingTerminalTitle(agent) || agent.program?.name || agent.app || "Agent";
}

// What Herdr's report says (its shape isn't documented: text, or an object holding it), as
// benni-spaces' reportText() and blockedReason() read it.
function reportedReason(report) {
  if (!report) return "";
  const text = typeof report === "string" ? report : report.message ?? report.detail ?? report.text ?? report.summary ?? "";
  return cleanTerminalTitle(typeof text === "string" ? text : "");
}

/**
 * Line 2: why Herdr says it is blocked (from `agent.report`, terminals()[].report), else
 * « space · tab ». `blocked` draws it in the alert colour.
 */
export function rowDetail(agent) {
  const reason = agent.status === "blocked" ? reportedReason(agent.report) : "";
  if (reason) return { text: reason, blocked: true };
  return { text: [agent.space_name, agent.tab_name].filter(Boolean).join(" · "), blocked: false };
}

/** Since the last status change, as benni-spaces' elapsed() writes it: <1m, 12m, 2h, 3d. */
export function elapsedText(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/** « il y a 3 min », « il y a 1 h 04 », « il y a 2 jours »: how long ago something was read or changed. */
export function agoText(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h ${String(minutes % 60).padStart(2, "0")}`;
  const days = Math.floor(hours / 24);
  return `il y a ${days} jour${days > 1 ? "s" : ""}`;
}

/**
 * The header's sentence: `lead` (« 2 t'attendent », drawn in the alert colour when `urgent`), then
 * `tail` (« 3 au travail · wsl hors ligne »), dropped under BREAKPOINTS.fullSummary.
 * rows: orderAgents' rows with their `status`; offline: names of machines not reachable.
 */
export function headerSummary(rows, { offline, width }) {
  const { waitingText, workingText } = summaryOf(rows);
  const parts = [workingText, ...offline.map((name) => `${name} hors ligne`)].filter(Boolean);
  const tail = width >= BREAKPOINTS.fullSummary && parts.length > 0 ? parts.join(" · ") : null;
  return { lead: waitingText, urgent: rows.some((row) => row.group === "waiting"), tail };
}

export const ROW_HEIGHT = { normal: 44, dense: 28, gap: 2, listPadding: 6 };

/**
 * Whether the "rest" group draws one-line rows: only when every row on two lines (plus `extraPx`
 * of fold line and notices) would not fit in the list's measured height (px at zoom 1; null:
 * not measured yet). Waiting and focused agents keep two lines either way.
 */
export function usesDenseRows(rows, heightPx, extraPx = 0) {
  if (!heightPx) return false;
  const normal = rows.length * (ROW_HEIGHT.normal + ROW_HEIGHT.gap) + 2 * ROW_HEIGHT.listPadding + extraPx;
  return normal > heightPx;
}
