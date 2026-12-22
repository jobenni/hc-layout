// Usage: tokens and API-equivalent cost, read from Claude Code's transcripts by engine/usage/.
// Topic "usage" moves when the figures changed after a read: call usage.summary again.

import type { Iso, ProjectId, ThreadId } from "../protocol.d.ts";

/** A local calendar day, "2026-12-22". */
export type UsageDay = string;

export interface UsageTokens {
  /** Input that was neither read from nor written to the cache. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  /** Thinking included. */
  output: number;
  thinking: number;
}

export interface UsageTotals {
  tokens: UsageTokens;
  /** input + cacheRead + cacheWrite + output. */
  totalTokens: number;
  /** Answers of the model, each counted once however many lines or transcripts repeat it. */
  messages: number;
  threads: number;
  /** What the same tokens cost at API prices, in USD. Null: no message has a known price. */
  costUsd: number | null;
  costByKind: { input: number; cacheRead: number; cacheWrite: number; output: number };
  /** What reading the cache saved against the full input price. */
  cacheSavingsUsd: number;
  /** Messages and tokens left out of costUsd because their model has no known price. */
  unpricedMessages: number;
  unpricedTokens: number;
}

export type UsageModel = UsageTotals & { model: string };
export type UsageProject = UsageTotals & { project: ProjectId; name: string; folder: string };
export type UsageAccount = UsageTotals & { configDir: string; name: string };
export type UsageThread = UsageTotals & { thread: ThreadId; title: string | null; project: ProjectId | null; lastAt: Iso };

export interface UsagePrices {
  /** Where prices come from: LiteLLM's public table, which carries the makers' published API prices. */
  source: string;
  fetchedAt: Iso | null;
  /** Why the table is missing or old, in French; null when it is fine. */
  problem: string | null;
  /** The person's own prices, which win over the table for that exact model name. */
  overrides: UsagePriceOverride[];
}
/** USD per million tokens. A cache price left out is worked out from `input`: a tenth to read, 1.25 times to write. */
export interface UsagePriceOverride { model: string; input: number; output: number; cacheRead?: number; cacheWrite?: number }

/** Narrows the figures to one login, one model, or both. */
export interface UsageFilter { account?: string; model?: string }

/** A read of the transcripts still under way: the figures beside it are partial. */
export interface UsageReading { readBytes: number; totalBytes: number }

export interface UsageSummary {
  since: UsageDay;
  until: UsageDay;
  timeZone: string;
  readAt: Iso | null;
  reading: UsageReading | null;
  totals: UsageTotals;
  /** Every day of the window, oldest first, empty days included. */
  days: (UsageTotals & { day: UsageDay; models: { model: string; totalTokens: number; costUsd: number | null }[] })[];
  /** With `days: 1`: every hour of that day in this Mac's time (23 or 25 when the clocks change), else null. `at`: when it starts. */
  hours: (UsageTotals & { at: Iso; models: { model: string; totalTokens: number; costUsd: number | null }[] })[] | null;
  /** Most tokens first, like the three lists below. */
  models: UsageModel[];
  projects: UsageProject[];
  accounts: UsageAccount[];
  prices: UsagePrices;
}

export interface UsageCalendar {
  reading: UsageReading | null;
  /** Every day asked for, oldest first, empty days included. */
  days: { day: UsageDay; totalTokens: number; costUsd: number | null; messages: number; threads: number }[];
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
}

export interface UsageRpc {
  /**
   * `refresh` reads the changed transcripts first; without it, figures up to a minute old may answer.
   * `day`, with `days: 1`: that day instead of today.
   */
  "usage.summary": (p: { days: 1 | 7 | 30 | 90; day?: UsageDay; refresh?: boolean } & UsageFilter) => UsageSummary;
  /** Figures outlive Claude's own cleanup of its transcripts: 400 days are kept. */
  "usage.calendar": (p: { days?: number } & UsageFilter) => UsageCalendar;
  /** The threads that used most over the window. */
  "usage.threads": (p: { days: 1 | 7 | 30 | 90; day?: UsageDay; project?: ProjectId; limit?: number } & UsageFilter) => { reading: UsageReading | null; threads: UsageThread[] };
  /** price null: back to the published one. Every past figure is counted again with it. */
  "usage.setPrice": (p: { model: string; price: Omit<UsagePriceOverride, "model"> | null }) => { overrides: UsagePriceOverride[] };
  /** One thread since it began, its subagents included. A message a fork copied stays with the thread that wrote it. */
  "usage.thread": (p: { id: ThreadId }) => { reading: UsageReading | null; totals: UsageTotals; models: UsageModel[] };
}
