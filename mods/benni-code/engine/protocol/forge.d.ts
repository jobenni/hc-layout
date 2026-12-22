// Pull requests and issues of the projects' repositories, on GitHub (gh) and Azure DevOps (az + REST).
// Every text ready to show (problems, events) is in French. Bodies are Markdown.
// Topic "forge" moves when a slow repository named in `waitingFor` has answered, and after a write:
// ask the list again without `refresh`, what was read is still there.

import type { Iso, ProjectId } from "../protocol.d.ts";

export type ForgeHost = "github" | "azure";
/** How every method names one pull request or issue. On Azure DevOps an issue is a work item. */
export interface ForgeItem { project: ProjectId; number: number }
/** Asks past the brief cache (30 s for lists, 20 s for one item, 5 min for a diff). */
interface Refresh { refresh?: boolean }

export interface ForgePerson {
  /** What `reviewers`, `assignees` and `author` take back. */
  id: string;
  login: string;
  name: string;
  /** Null on Azure DevOps, whose pictures need a sign-in. */
  avatarUrl: string | null;
  kind: "person" | "team" | "bot";
}
export interface ForgeLabel { name: string; color: string | null; description: string | null }

export interface ForgeProblem {
  reason: "missing-tool" | "signed-out" | "no-access" | "unsupported" | "rate-limited" | "not-found" | "failed";
  /** In French, with the command to run when there is one. */
  message: string;
  projects: ProjectId[];
  repository: string;
}

/** The projects a list can cover, for its filter. */
export interface ForgeRepository {
  projects: ProjectId[];
  host: ForgeHost;
  /** "owner/name", or "organisation/project/name" on Azure DevOps. */
  repository: string;
  url: string;
}

interface ForgeList {
  /** What could not be read. When nothing at all could, the method fails with the reason instead. */
  problems: ForgeProblem[];
  /** Repositories still answering; the topic "forge" moves when they have. */
  waitingFor: string[];
  /** A repository had more than `limit`. */
  hasMore: boolean;
  readAt: Iso;
}

// ── Pull requests ───────────────────────────────────────────────────────────────────────────────

export type PullRequestState = "open" | "draft" | "merged" | "closed";
export type ChecksState = "passing" | "failing" | "pending" | "none";
export type ReviewDecision = "approved" | "changes" | "required";
export type MergeMethod = "merge" | "squash" | "rebase" | "rebase-merge";

export interface PullRequestRow {
  project: ProjectId;
  host: ForgeHost;
  repository: string;
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  author: ForgePerson | null;
  headBranch: string;
  baseBranch: string;
  mergeable: "yes" | "conflicts" | "unknown";
  /** Null, here and below: the host does not say it in a list (Azure DevOps). */
  checks: ChecksState | null;
  review: ReviewDecision | null;
  added: number | null;
  removed: number | null;
  files: number | null;
  comments: number | null;
  labels: ForgeLabel[];
  mine: boolean;
  reviewRequested: boolean;
  stack: { position: number; size: number } | null;
  createdAt: Iso;
  /** On Azure DevOps, when it was closed or else created: it dates no other change. */
  updatedAt: Iso;
}

export interface PullRequestFilters extends Refresh {
  state?: "open" | "merged" | "closed" | "all";
  involvement?: "all" | "mine" | "review";
  projects?: ProjectId[];
  text?: string;
  draft?: "only" | "hide";
  /** GitHub only, like `checks`: a problem of reason "unsupported" says it for the other repositories. */
  review?: ReviewDecision;
  checks?: "passing" | "failing";
  labels?: string[];
  /** A login on GitHub, an id on Azure DevOps. */
  author?: string;
  /** Per repository, 50 unless said, 100 at most. */
  limit?: number;
}

export interface PullRequestCheck {
  id: string;
  name: string;
  /** Workflow or pipeline it belongs to. */
  group: string | null;
  outcome: "success" | "failure" | "pending" | "cancelled" | "skipped" | "neutral" | "action-required";
  description: string | null;
  required: boolean;
  url: string | null;
  startedAt: Iso | null;
  endedAt: Iso | null;
  /** `forge.pull.checkLog` can read it. */
  hasLog: boolean;
}

export type PullRequestAction = "merge" | "ready" | "draft" | "close" | "reopen" | "update-branch" | "auto-merge" | "cancel-auto-merge";
export type ReviewVerdict = "comment" | "approve" | "request-changes" | "wait-for-author" | "approve-with-suggestions";

export interface PullRequestDetail extends PullRequestRow {
  body: string;
  headSha: string;
  baseSha: string | null;
  mergedAt: Iso | null;
  mergedBy: ForgePerson | null;
  closedAt: Iso | null;
  /** What stands in the way of a merge, in French; null when nothing known does. */
  blockedBy: string | null;
  reviewers: (ForgePerson & { verdict: "requested" | "approved" | "changes" | "waiting" | "commented" | "dismissed"; required: boolean })[];
  checkRuns: PullRequestCheck[];
  autoMerge: { method: MergeMethod | null } | null;
  /** The whole stack, the layer nearest the base branch first; null outside a stack. */
  stackLayers: { number: number; title: string; state: PullRequestState; headBranch: string; current: boolean }[] | null;
  reactions: Reaction[];
  /** Its branch is in someone else's repository. */
  fromFork: boolean;
  /** Merged or closed, and its branch is there to delete (forge.pull.deleteBranch checks again). */
  canDeleteBranch: boolean;
  /** GitHub's merge queue: the base branch has none, it can go in (forge.pull.queue), it waits in it. */
  queue: "none" | "open" | "waiting";
  /** What this account may do now: the only actions to offer. */
  actions: PullRequestAction[];
  /** Methods the repository allows, the usual one first. */
  mergeMethods: MergeMethod[];
  can: { comment: boolean; resolve: boolean; requestReviewers: boolean; label: boolean; edit: boolean; verdicts: ReviewVerdict[] };
}

export type ReactionName = "+1" | "-1" | "laugh" | "hooray" | "confused" | "heart" | "rocket" | "eyes";
/** Only those someone put. Azure DevOps has "+1" alone, on a pull request's comments. */
export interface Reaction { name: ReactionName; count: number; mine: boolean }
/** canEdit: this account may change its text (forge.pull.editComment, forge.issue.editComment). */
interface Reactable { reactions: Reaction[]; canEdit: boolean }

export interface ReviewComment extends Reactable { id: string; author: ForgePerson | null; body: string; at: Iso; editedAt: Iso | null; url: string | null }
export interface ReviewThread {
  id: string;
  /** Null: about the whole pull request (Azure DevOps lets those be resolved too). */
  path: string | null;
  line: number | null;
  startLine: number | null;
  side: "old" | "new";
  resolved: boolean;
  outdated: boolean;
  canReply: boolean;
  canResolve: boolean;
  /** The few lines of diff it was written on, when the host gives them. */
  diffHunk: string | null;
  comments: ReviewComment[];
}

export type TimelineEntry = { id: string; at: Iso; author: ForgePerson | null } & (
  | { kind: "comment"; body: string; editedAt: Iso | null; url: string | null; thread: string | null } & Reactable
  /** `threads`: the review threads it opened. */
  | { kind: "review"; verdict: ReviewVerdict | "dismissed"; body: string; url: string | null; threads: string[] } & Reactable
  | { kind: "commit"; sha: string; title: string; url: string | null }
  /** `text` follows the author's name: "a fusionné la pull request". */
  | { kind: "event"; event: string; text: string }
);

export interface PullRequestCommit { sha: string; title: string; body: string; author: string; at: Iso; url: string | null; added: number | null; removed: number | null; files: number | null; checks: ChecksState | null }

export interface PullRequestActivity {
  /** Oldest first. */
  timeline: TimelineEntry[];
  threads: ReviewThread[];
  commits: PullRequestCommit[];
  /** ForgePerson.id of the account that reads: what it wrote is the person's, or their agents'. */
  viewer: string | null;
  /** Older entries were left out (100 of each kind at most). */
  truncated: boolean;
}

export interface ChangedFile {
  path: string;
  previousPath: string | null;
  change: "added" | "modified" | "removed" | "renamed";
  /** Null while `patch` is not read. */
  added: number | null;
  removed: number | null;
  /** Unified diff of this file with its "diff --git" header. */
  patch: string | null;
  /** Why there is no patch; "not-read": ask again with `path`. */
  withheld: "binary" | "too-large" | "not-read" | null;
}
export interface PullRequestDiff { files: ChangedFile[]; hasMoreFiles: boolean }

export interface CheckLog {
  steps: { name: string; outcome: PullRequestCheck["outcome"]; durationMs: number | null }[];
  /** The end of the log, 400 KB at most, without its timestamps and colours. */
  text: string;
  truncated: boolean;
  url: string | null;
}

export interface DraftReviewComment { path: string; line: number; startLine?: number; side: "old" | "new"; body: string }

// ── Issues ──────────────────────────────────────────────────────────────────────────────────────

export interface IssueRow {
  project: ProjectId;
  host: ForgeHost;
  repository: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  /** The host's own word: "Ouverte", "Terminée", "Active", "To Do"… */
  stateName: string;
  /** "Bug", "User Story"… on Azure DevOps. */
  type: string | null;
  author: ForgePerson | null;
  assignees: ForgePerson[];
  labels: ForgeLabel[];
  comments: number;
  createdAt: Iso;
  updatedAt: Iso;
  closedAt: Iso | null;
}

export interface IssueFilters extends Refresh {
  state?: "open" | "closed" | "all";
  involvement?: "all" | "assigned" | "authored" | "mentioned";
  projects?: ProjectId[];
  text?: string;
  labels?: string[];
  assignee?: string;
  sort?: "updated" | "created";
  limit?: number;
}

export interface IssueDetail extends IssueRow {
  reactions: Reaction[];
  body: string;
  timeline: TimelineEntry[];
  pullRequests: { number: number; title: string; url: string; state: PullRequestState; repository: string }[];
  /** States `forge.issue.setState` takes; the current one included. */
  states: { id: string; name: string; closes: boolean }[];
  can: {
    comment: boolean; edit: boolean; setState: boolean; label: boolean; assign: boolean;
    /** False on a work item written in HTML: saving Markdown there would lose its layout for good. */
    editBody: boolean;
  };
  truncated: boolean;
}

export interface ForgeCandidates {
  people: ForgePerson[];
  labels: ForgeLabel[];
  /** Kinds of issue to create, the usual one first; empty on GitHub. */
  issueTypes: string[];
}

/** What a write answers: it is done, and later reads see it. */
type Done = null;

export interface ForgeRpc {
  "forge.repositories": (p: {}) => { repositories: ForgeRepository[]; problems: ForgeProblem[] };
  /** Forgets every read, or one project's. */
  "forge.refresh": (p: { project?: ProjectId }) => Done;
  /** People and labels for the pickers; `text` narrows people. */
  "forge.candidates": (p: { project: ProjectId; text?: string } & Refresh) => ForgeCandidates;

  "forge.pulls": (p: PullRequestFilters) => ForgeList & { pullRequests: PullRequestRow[] };
  "forge.pull": (p: ForgeItem & Refresh) => PullRequestDetail;
  "forge.pull.activity": (p: ForgeItem & Refresh) => PullRequestActivity;
  /** `commit`: that commit's own changes. `path`: that file alone, however large the pull request. */
  "forge.pull.diff": (p: ForgeItem & Refresh & { commit?: string; path?: string }) => PullRequestDiff;
  "forge.pull.checkLog": (p: ForgeItem & Refresh & { check: string }) => CheckLog;
  "forge.pull.comment": (p: ForgeItem & { body: string }) => Done;
  "forge.pull.reply": (p: ForgeItem & { thread: string; body: string }) => Done;
  "forge.pull.resolve": (p: ForgeItem & { thread: string; resolved: boolean }) => Done;
  "forge.pull.review": (p: ForgeItem & { verdict: ReviewVerdict; body?: string; comments?: DraftReviewComment[]; expectedHead: string }) => Done;
  /** comment: the id of a comment or review; null, the pull request itself. */
  "forge.pull.react": (p: ForgeItem & { comment: string | null; reaction: ReactionName; on: boolean }) => Done;
  "forge.pull.editComment": (p: ForgeItem & { comment: string; body: string }) => Done;
  /** GitHub only, like the four below but deleteBranch. changedSince: seen, then changed by a later push. */
  "forge.pull.viewedFiles": (p: ForgeItem & Refresh) => { files: { path: string; viewed: boolean; changedSince: boolean }[] };
  "forge.pull.setViewed": (p: ForgeItem & { paths: string[]; viewed: boolean }) => Done;
  /** Refused while the pull request is open, for a main or a fork's branch, or once the branch has moved on. */
  "forge.pull.deleteBranch": (p: ForgeItem) => Done;
  /** Opens the pull request that undoes this merged one. */
  "forge.pull.revert": (p: ForgeItem & { title?: string; body?: string; draft?: boolean }) => { number: number; url: string };
  "forge.pull.queue": (p: ForgeItem & ({ on: true; expectedHead: string } | { on: false })) => Done;
  "forge.pull.reviewers": (p: ForgeItem & { add?: string[]; remove?: string[] }) => Done;
  "forge.pull.labels": (p: ForgeItem & { add?: string[]; remove?: string[] }) => Done;
  "forge.pull.edit": (p: ForgeItem & { title?: string; body?: string; baseBranch?: string }) => Done;
  /** `expectedHead` (merge, auto-merge, update-branch): refused when the branch moved since it was read. */
  "forge.pull.act": (p: ForgeItem & (
    | { action: "merge"; method: MergeMethod; expectedHead: string; deleteBranch?: boolean }
    | { action: "auto-merge"; method: MergeMethod; expectedHead: string; deleteBranch?: boolean }
    | { action: "update-branch"; method?: "merge" | "rebase"; expectedHead: string }
    | { action: "cancel-auto-merge" | "ready" | "draft" | "close" | "reopen" }
  )) => Done;

  "forge.issues": (p: IssueFilters) => ForgeList & { issues: IssueRow[] };
  "forge.issue": (p: ForgeItem & Refresh) => IssueDetail;
  "forge.issue.create": (p: { project: ProjectId; title: string; body?: string; labels?: string[]; assignees?: string[]; type?: string }) => { number: number; url: string };
  "forge.issue.comment": (p: ForgeItem & { body: string }) => Done;
  "forge.issue.react": (p: ForgeItem & { comment: string | null; reaction: ReactionName; on: boolean }) => Done;
  "forge.issue.editComment": (p: ForgeItem & { comment: string; body: string }) => Done;
  "forge.issue.edit": (p: ForgeItem & { title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; addAssignees?: string[]; removeAssignees?: string[] }) => Done;
  "forge.issue.setState": (p: ForgeItem & { state: string }) => Done;
}
