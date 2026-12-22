// How Claude says a usage limit stopped a turn: a rate_limit_event it sends when a window changes, the
// same facts on each answer it was refused, and a result that failed. None says it all alone.

import { WINDOW_LABELS } from "./accounts.js";

const STOPS = new Set([undefined, null, "api_error", "blocking_limit"]);
const TOO_MANY_REQUESTS = 429;

const paysBeyond = ({ overageStatus, isUsingOverage, overageInUse }) => ["allowed", "allowed_warning"].includes(overageStatus) || isUsingOverage === true || overageInUse === true;
const resetOf = ({ resetsAt }) => (Number.isFinite(resetsAt) && resetsAt > 0 ? new Date(resetsAt * 1000).toISOString() : null);

export class LimitSigns {
  constructor() {
    this.forget();
  }

  /** Before each message of the person: an old refusal says nothing of the next turn. */
  forget() {
    this.refusedWindows = new Map();
    this.wasRefused = false;
  }

  hear(message) {
    if (message.type === "rate_limit_event") this.window(message.rate_limit_info);
    if (message.type !== "assistant" || message.parent_tool_use_id) return;
    this.wasRefused = message.error === "rate_limit";
    const info = message.api_error_params?.rate_limit_info;
    if (this.wasRefused && info) this.window(info);
  }

  window(info) {
    if (!info) return;
    const type = info.rateLimitType ?? "unknown";
    if (info.status === "rejected" && !paysBeyond(info)) this.refusedWindows.set(type, resetOf(info));
    else if (info.status !== "rejected" || paysBeyond(info)) this.refusedWindows.delete(type);
  }

  /** { window, resetsAt } when a limit is what made this result fail, else null. */
  stopOf({ api_error_status: status, terminal_reason: reason }) {
    const refused = [...this.refusedWindows].sort(([, one], [, other]) => (other ?? "").localeCompare(one ?? ""));
    const isLimit = status === TOO_MANY_REQUESTS || ((refused.length > 0 || this.wasRefused) && (status === undefined || status === null));
    if (!isLimit || !STOPS.has(reason)) return null;
    // Every refused window must open again: the last one to do so counts.
    const [[type, resetsAt] = [null, null]] = refused;
    return { window: WINDOW_LABELS[type] ?? null, resetsAt };
  }
}
