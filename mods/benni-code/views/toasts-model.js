// The notifications on screen: how many, for how long, and where they cover nothing. No host call here.

import { CHAT_WIDTH, TOPBAR_HEIGHT } from "../ui/tokens.js";

export const STACK_MAX = 3;
const SHOWN_MS = { error: 9000, warning: 7000, info: 4000, success: 4000 };

/** @typedef {{ id: string, title: string, body: string, level: "info" | "success" | "warning" | "error", action: { name: string, args?: object } | null, until: number }} Toast */

/** The stack with `given` on top. The same words again only start its time over; past the maximum, the oldest go. */
export function withToast(stack, given, now) {
  const level = SHOWN_MS[given.level] ? given.level : "info";
  const toast = { id: given.id, title: given.title ?? "", body: given.body ?? "", level, action: given.action?.name ? given.action : null, until: now + (given.timeout ?? SHOWN_MS[level]) };
  return [toast, ...stack.filter((one) => one.title !== toast.title || one.body !== toast.body)].slice(0, STACK_MAX);
}

export const stillShown = (stack, now) => stack.filter((toast) => toast.until > now);

export const TOAST_WIDTH = 360;
const NARROWEST = 260;
const MARGIN = 12;

/**
 * Where the stack goes, in the px a view writes: under the header, centered over the conversation, left of the
 * details card. Without room there it stands on the sidebar's list. The composer and the panels are lower or beside.
 * `sidebar` is its width (0 when hidden), `chat` the conversation's, `card` what the details card takes of it.
 */
export function toastPlace({ sidebar, chat, card }) {
  const room = chat - card - MARGIN * 2;
  const y = TOPBAR_HEIGHT + MARGIN;
  if (room < NARROWEST && sidebar >= NARROWEST) return { x: MARGIN, y: y + 40, width: sidebar - MARGIN * 2 };
  const width = Math.min(TOAST_WIDTH, Math.max(NARROWEST, room));
  return { x: sidebar + MARGIN + Math.max(0, (Math.min(room, chat) - width) / 2), y, width };
}

export const chatRoomFallback = CHAT_WIDTH;

/** The thread an outside notification is about: Herdr's own name the terminal of the agent. */
export function threadOfToast(action, threads) {
  if (!action) return null;
  const own = action.name.match(/^benni-code\.open-thread-(.+)$/)?.[1];
  if (own) return own;
  const terminal = action.args?.terminal;
  return terminal ? threads.find(({ status }) => status.kind === "elsewhere" && status.terminal === terminal)?.id ?? null : null;
}
