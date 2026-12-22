// Worktrees that can go, and removing the ones the person picked. Nothing is ever removed on its own or by force.

import type { Iso, ProjectId, ThreadId } from "../protocol.d.ts";

export interface WorktreeReport {
  folder: string;
  project: ProjectId;
  branch: string | null;
  /** The commit it stands on: what worktree.remove takes back, so that only what was seen is removed. */
  head: string;
  threads: ThreadId[];
  /** Why it is no longer needed: all its threads are settled or archived, or its pull request is merged. */
  doneBecause: ("settled" | "merged")[];
  /** What keeps it, in French; empty when it can be removed. */
  obstacles: string[];
  removable: boolean;
  /** Files git ignores (.env, node_modules…) that would go with it: 20 names at most, folders end with "/", `losesForGood` first. */
  ignored: string[];
  /**
   * Every ignored file or folder that nothing makes again and that git keeps nowhere: .env, keys, local databases…
   * Show them all before removing, and send them back with worktree.remove, which refuses without them.
   */
  losesForGood: string[];
}

export interface WorktreeRpc {
  /** Every worktree of the projects on disk, removable ones first. Takes seconds when there are many. */
  "worktree.report": (p: { project?: ProjectId }) => { worktrees: WorktreeReport[]; readAt: Iso };
  /** Checks each one again right before removing it. The branch stays; `problem` says why one was kept. */
  "worktree.remove": (p: { worktrees: { folder: string; head: string; /** WorktreeReport.losesForGood, once the person has seen and accepted it; may be left out only when it is empty. */ losesForGood?: string[] }[] }) => { results: { folder: string; removed: boolean; problem: string | null }[] };
}
