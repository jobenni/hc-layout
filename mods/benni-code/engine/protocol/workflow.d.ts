// Runs of Claude Code's own Workflow tool: a script that chains agents inside one session. Read only.
// Topics: "workflows:<thread>" holds a { runs } (thread left empty: every thread's), "workflow:<thread>/<run>"
// a WorkflowRunDetail.

import type { Iso, ThreadId, TimelineItem } from "../protocol.d.ts";

/** "stopped": ended by hand. "interrupted": its session went away before it ended. */
export type WorkflowStatus = "running" | "completed" | "failed" | "stopped" | "interrupted";

interface WorkflowFacts {
  id: string;
  thread: ThreadId;
  name: string;
  description: string;
  status: WorkflowStatus;
  startedAt: Iso | null;
  /** null until it ends, and for an interrupted run. */
  durationMs: number | null;
  agents: { total: number; done: number; failed: number };
  /** Known once it ended. */
  tokens: number | null;
  toolCalls: number | null;
  error: string | null;
}

export interface WorkflowRun extends WorkflowFacts { phases: number }

export interface WorkflowRunDetail extends WorkflowFacts {
  /** The script's phases in order; title null gathers the agents outside any phase. */
  phases: { title: string | null; agents: WorkflowAgent[] }[];
  logs: unknown[];
  /** What the script returned, any JSON. */
  result: unknown;
}

export interface WorkflowAgent {
  id: string;
  label: string;
  phase: string | null;
  state: "queued" | "running" | "done" | "failed" | "stopped";
  model: string | null;
  tokens: number | null;
  toolCalls: number | null;
  startedAt: Iso | null;
  durationMs: number | null;
  lastActivity: string;
  /** Its beginning; the whole of it opens the transcript. */
  prompt: string;
  /** Whole while the run goes on, its beginning as text once it ended: the transcript has the rest. */
  result: unknown;
  error: string | null;
}

export interface WorkflowRpc {
  /** Newest first; without `thread`, every thread's. Default limit 100. */
  "workflow.list": (p: { thread?: ThreadId; limit?: number }) => { runs: WorkflowRun[] };
  "workflow.run": (p: { thread: ThreadId; id: string }) => WorkflowRunDetail;
  /** One agent's conversation. Give back `revision` to get items null when nothing moved. */
  "workflow.transcript": (p: { thread: ThreadId; id: string; agent: string; revision?: string }) => { revision: string; items: TimelineItem[] | null };
}
