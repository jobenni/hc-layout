// Scheduled tasks: a message sent to a new thread at set times. Topic "schedule" holds a ScheduleList.
// A time missed while the Mac slept or the engine was off runs once, late; the ones after it are counted
// in `skipped`, never run.

import type { Effort, InteractionMode, Iso, ProjectId, RuntimeMode, ThreadId } from "../protocol.d.ts";

export type TaskTiming =
  /** Runs when any of them matches, in this Mac's time. Five fields, numbers, lists, ranges and steps. */
  | { kind: "cron"; expressions: string[] }
  | { kind: "interval"; everyMinutes: number }
  /** Once, then the task is disabled. A date already past is refused for an enabled task. */
  | { kind: "once"; at: Iso };

export type TaskTarget =
  | { in: "new" }
  /** The message joins this conversation, queued while it works; the thread's own model and modes apply, not the task's. */
  | { in: "thread"; thread: ThreadId };

/**
 * A command run by /bin/sh in the task's folder before the agent; only exit code 0 starts it. Its output is
 * thrown away: nothing it prints reaches the agent. A view sends here only what the person typed in the
 * form's own field, never a text that comes from an agent, a repository or an import.
 */
export interface TaskGate { command: string; /** 60 unless said, 600 at most. */ timeoutSeconds?: number }

export interface ScheduledTaskDraft {
  title: string;
  prompt: string;
  project: ProjectId;
  model: string | null;
  effort: Effort | null;
  runtimeMode: RuntimeMode;
  interactionMode: InteractionMode;
  workspace: { in: "checkout" } | { in: "worktree"; base?: string } | { in: "folder"; folder: string };
  timing: TaskTiming;
  enabled: boolean;
  /** A new thread unless said. */
  target?: TaskTarget;
  gate?: TaskGate | null;
  /** The old routine it comes from, which schedule.importable then leaves out. */
  importedFrom?: string | null;
}

export interface ScheduledTask extends Required<ScheduledTaskDraft> {
  id: string;
  createdAt: Iso;
  updatedAt: Iso;
  /** null while disabled, and once a single date has passed. */
  nextRunAt: Iso | null;
  lastRun: ScheduledRun | null;
  /** The thread whose agent made it with its tools; null for the person's own. It runs only while its project has `agentTools`. */
  startedBy: ThreadId | null;
}

export interface ScheduledRun {
  id: string;
  task: string;
  title: string;
  at: Iso;
  trigger: "schedule" | "hand";
  /** When it should have started; null for a run started by hand. */
  dueAt: Iso | null;
  /** Later times that passed before this late run, and will not run. */
  skipped: number;
  /** Once started, how the work goes is the thread's own status. */
  state: { kind: "starting" } | { kind: "started"; thread: ThreadId } | { kind: "failed"; error: string }
    /** Its gate answered another code than 0: no agent was started. */
    | { kind: "skipped"; exitCode: number };
}

export interface ScheduleList { tasks: ScheduledTask[]; timeZone: string }

/** A routine of the former layout. Saving its draft (schedule.save) is the import; it comes disabled. */
export type ImportableRoutine = { id: string; title: string; folder: string; wasEnabled: boolean } & (
  | { problem: null; draft: ScheduledTaskDraft }
  | { problem: string; draft: null }
);

export interface ScheduleRpc {
  "schedule.list": (p: {}) => ScheduleList;
  /** With `id`, replaces that task; its next time stays when the timing did not change. */
  "schedule.save": (p: ScheduledTaskDraft & { id?: string }) => ScheduledTask;
  "schedule.enable": (p: { id: string; enabled: boolean }) => ScheduledTask;
  /** Its history goes with it; its threads stay. */
  "schedule.remove": (p: { id: string }) => null;
  /** Starts it now, enabled or not, without moving its next time, its gate asked like at any run. Answers once the thread started or failed. */
  "schedule.run": (p: { id: string }) => ScheduledRun;
  /** Newest first, 50 kept per task. Default limit 100. */
  "schedule.history": (p: { task?: string; limit?: number }) => { runs: ScheduledRun[] };
  /** The next five times, or the error to show under the field. */
  "schedule.preview": (p: { timing: TaskTiming }) => { times: Iso[] };
  "schedule.importable": (p: {}) => { routines: ImportableRoutine[] };
}
