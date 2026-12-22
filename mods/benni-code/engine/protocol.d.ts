// The wire between the engine (engine/server.js) and the views. HTTP over a private Unix socket:
//   POST /rpc/<method>  body: that method's params   → { ok: true, result } | { ok: false, error }
//   POST /sync          body: SyncRequest            → SyncResponse, held until a topic moves (25 s at most)
// The engine is the only writer of its state folder. A thread is one Claude Code session: its id is
// the session id, and its transcript stays Claude's own file.
//
// Contract changes since the first version, newest last:
//   - status "elsewhere" says what the other program does: `activity`.
//   - a topic of SyncResponse may carry `error`, with `value: null` (an unknown thread, for one).
//   - project.commands: the slash commands to offer before a thread exists.
//   - engine.about, engine.stop.
//   - PendingRequest.subagent: the Subagent that asks, null for the main agent. A request may outlive the turn.
//   - thread.queue.edit: changes a queued message in place.
//   - thread.fork takes `at`: the assistant item the copy stops after.
//   - thread.rewind: back to before a message, with or without the files Claude edited since.
//   - thread.stopSubagent: stops one running sub-agent.
//   - ThreadSummary.fast and thread.configure `fast`: fast mode, refused for a model without supportsFast.
//   - git.commit takes `files`; git.diff takes `base` (scope "branch") and scope "commit"; git.commits lists.
//   - AccountUsage.models: each login has its own; Shell.models are those of the login used last.
//   - thread.turnDiff: the patch of the files Claude edited in one turn.
//   - thread.delete: the thread leaves this app; Claude's transcript stays on disk.
//   - thread.watch and ThreadSummary.watch: a pull request watched for the thread; its news is one automatic message.
//   - QueuedMessage.automatic and the "user" item's `automatic`: a message this app wrote, not the person.
//   - ThreadSummary.limit, .resumeAtReset, thread.resumeAtReset, thread.resume: a turn stopped by a usage limit.
//   - Settings.resumeAtReset, .snoozeUntilReset (both off) and .settleWhenMerged (on).
//   - usage.summary: one day by hour (`days: 1`, `day`); every usage method but usage.thread takes `account` and `model`.
//   - usage.setPrice, UsagePrices.overrides: the person's own price for a model.
//   - account.refresh and AccountUsage.problem: reads the limits again now.
//   - schedule: timing "once", `target` (an existing thread), `gate` (a command that must exit 0), run state "skipped".
//   - project.change takes `configDir` and `defaults`; Project.defaults; thread.create without `workspace` follows them.
//   - worktree.report, worktree.remove (protocol/worktree.d.ts): what can be cleaned up, nothing removed on its own.
//   - ThreadSummary.group, Shell.groups, group.create, group.join, group.leave, group.rename.
//   - thread.regenerateTitle; ThreadSummary.issues, thread.linkIssue, thread.unlinkIssue.
//   - git.createPullRequest works on Azure DevOps and takes `base`; git.draftCommit and git.draftPullRequest write the texts.
//   - thread.create in "pull-request": a worktree on a pull request's branch.
//   - ThreadSummary.linkedPullRequests, thread.linkPullRequest, thread.unlinkPullRequest.
//   - forge: reactions, canEdit, react, editComment, viewedFiles, setViewed, deleteBranch, revert, queue (protocol/forge.d.ts).
//   - thread.subagent and topic "subagent:<thread>/<subagent>": a sub-agent's own conversation.
//   - PullRequestActivity.viewer: the id of the account that reads (protocol/forge.d.ts).
//   - approval requests carry `input` (every field Claude gave) and `always` (what "always" grants, one French line each): show both.
//   - QueuedMessage.undelivered: said, but Claude never got it (a start that failed, a stop): it goes first with the next message.
//   - thread.configure rejects when Claude refuses, and the summary keeps what still runs; the mode after a plan is the one Claude says.
//   - thread.respond takes only "allow", "always" (when `canAlways`) and "deny"; unknown modes, scopes and flags are refused everywhere.
//   - WorktreeReport.losesForGood, and worktree.remove wants it back: ignored files (.env…) a removal would destroy (protocol/worktree.d.ts).
//   - PullRequestWatch.news.waitsFor "person" also when Claude could not start to read it.
//   - Project.agentTools (off) and project.change `agentTools`: its threads' Claudes get tools on threads, pull requests, issues and tasks.
//   - ThreadSummary.startedBy and the "user" item's `automatic` "agent": a thread another one started, a message another one wrote.
//   - Settings.agentThreadsEach (10) and .agentThreadsDepth (2): how many threads and tasks a thread may start, how far from the person's own.
//   - ScheduledTask.startedBy: the thread whose agent made the task (protocol/schedule.d.ts).
//   - mcp.servers, .add, .change, .remove, .enable, .signIn; approval.list, .revoke (protocol/mcp.d.ts).
//   - ThreadDetail.background, thread.background.output, thread.background.stop: shells and monitors left running.
//   - ThreadDetail.suggestion and Settings.suggestNextMessage (off): the next message Claude suggests.
//   - thread.clear, also what "/clear" sent to a thread does: Claude forgets, the thread and what it shows stay.
//   - Settings.compactIdleAfterMinutes and .fallbackModel (both null: off).
//   - project.repositories, workspace `repositories`, ThreadSummary.repositories: a folder that holds several repositories.
//   - project.clone, project.stopClone and topic "clones" (a { clones: Clone[] }).
//   - thread.create without `project`: a folder of its own, filed under the project with `scratch`; project.add on that folder makes it one.
//   - thread.move and ThreadSummary.movedFrom: filed under another project, its folder unmoved.
//   - ProjectAction in Project.scripts: `runAt`, `waits`, `stopAtSettle`; project.offeredActions, project.approveAction.
//   - "notice" items also tell the project's commands as they run, the same id from "en cours" to its end.
//   - Settings.keepAwake (on) and .gitFetchMinutes (null: never).
//   - PendingRequest kind "trust" and status "waiting" for "trust": no Claude starts in a folder before the person trusts it; the message waits, undelivered.
//   - thread.respond takes "allow" or "deny" for it, and `servers`: the `.mcp.json` servers approved with the folder.
//   - mcp.approve; a `.mcp.json` server nobody approved no longer starts in a thread; ThreadDetail.mcpServers tells it as "unapproved" or "disabled".
//   - every call but engine.about may show the key: `curl -H @<state folder>/engine-key`; it will be required once the views send it.

export type Iso = string;
export type ThreadId = string;
export type ProjectId = string;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
/** T3's runtime modes, as Claude's permission modes. */
export type RuntimeMode = "default" | "acceptEdits" | "auto" | "bypassPermissions";
export type InteractionMode = "build" | "plan";

export type ThreadStatus =
  | { kind: "idle" }
  | { kind: "starting"; since: Iso }
  | { kind: "working"; since: Iso }
  | { kind: "compacting"; since: Iso }
  | { kind: "waiting"; since: Iso; for: "approval" | "answer" | "plan" | "trust" }
  | { kind: "failed"; at: Iso; message: string }
  /** Another program (a terminal, the T3 app) runs this session: shown live, not driven from here. */
  | { kind: "elsewhere"; since: Iso; terminal: string | null; activity: "idle" | "working" | "waiting" };

export interface Project {
  id: ProjectId;
  name: string;
  folder: string;
  configDir: string;
  repository: { host: "github" | "azure" | "gitlab" | "other"; owner: string; name: string; url: string } | null;
  pinned: boolean;
  hidden: boolean;
  scripts: ProjectAction[];
  /** The Claudes of its threads get this app's tools (threads, pull requests, issues, tasks), and threads elsewhere may reach it. */
  agentTools: boolean;
  /** The one project of the threads that have none; only listed while there are some. */
  scratch: boolean;
  /** What its new threads start with; null: the Settings decide. */
  defaults: ProjectDefaults;
  updatedAt: Iso;
}
/**
 * A command the person typed here, or approved from what the repository offers. project.change needs only id,
 * name and command. In a worktree an agent asked for, those with `runAt` run only when that agent bypasses permissions.
 */
export interface ProjectAction {
  id: string;
  name: string;
  command: string;
  icon: string;
  /** "worktree": when one is made for a thread. "settle": when its thread is put away, in its worktree only. null: by hand. */
  runAt?: "worktree" | "settle" | null;
  /** runAt "worktree": Claude starts once it is over (10 minutes at most), whether it worked or not; false: it goes on in a terminal. True unless said. */
  waits?: boolean;
  /** Its terminal is ended when the last thread of the folder is put away. */
  stopAtSettle?: boolean;
}
/** From the repository's t3.json; `approved`: the person already has this very text in Project.scripts. */
export type OfferedAction = Omit<ProjectAction, "id"> & { approved: boolean };
/** path: in the project's folder, "" for the folder itself. */
export interface ProjectRepository { path: string; name: string; folder: string; branch: string | null; repository: Project["repository"]; /** Without one, no worktree can be made of it. */ hasCommits: boolean }
export interface Clone {
  id: string;
  /** Without its password, if it had one. */
  url: string;
  folder: string;
  startedAt: Iso;
  state: { kind: "running"; step: "connect" | "count" | "compress" | "receive" | "resolve" | "checkout"; percent: number | null } | { kind: "done"; project: ProjectId } | { kind: "failed"; problem: string };
}
export interface ProjectDefaults {
  model: string | null;
  effort: Effort | null;
  runtimeMode: RuntimeMode | null;
  interactionMode: InteractionMode | null;
  newThreadIn: "checkout" | "worktree" | null;
}

export interface ThreadSummary {
  id: ThreadId;
  project: ProjectId;
  title: string;
  folder: string;
  worktree: boolean;
  branch: string | null;
  model: string | null;
  effort: Effort | null;
  fast: boolean;
  runtimeMode: RuntimeMode;
  interactionMode: InteractionMode;
  status: ThreadStatus;
  /** Finished since the person last opened it. */
  unread: boolean;
  pinnedAt: Iso | null;
  settledAt: Iso | null;
  snoozedUntil: Iso | null;
  archivedAt: Iso | null;
  /** The thread it was forked from (side chat, handoff), if any. */
  parent: ThreadId | null;
  /** The thread whose agent started it with its tools. */
  startedBy: ThreadId | null;
  /** Its folder's own project when it is filed under another: the one to name for its pull request. */
  movedFrom: ProjectId | null;
  /** Repositories its folder holds side by side (paths in it), each on `branch`; empty for an ordinary folder. */
  repositories: string[];
  queued: number;
  runningSubagents: number;
  pullRequest: PullRequestRef | null;
  watch: PullRequestWatch | null;
  /** The usage limit that stopped its last turn; null as soon as something is said again. */
  limit: UsageLimitStop | null;
  /** Its own choice, else Settings.resumeAtReset. */
  resumeAtReset: boolean;
  group: GroupId | null;
  issues: IssueRef[];
  /** Those the person linked; the one of its branch is `pullRequest`. */
  linkedPullRequests: PullRequestLink[];
  createdAt: Iso;
  updatedAt: Iso;
}

/** A failing check, a review or comment from someone else, or a conflict, sent to the thread as one message. */
export interface PullRequestWatch {
  project: ProjectId;
  number: number;
  title: string;
  url: string;
  since: Iso;
  /** Last time the forge answered. Read every two minutes, less often while it fails. */
  readAt: Iso | null;
  /** Why the last read failed, in French. */
  problem: string | null;
  /**
   * News not sent yet; its message is in ThreadDetail.queue, where it can be dropped or sent now.
   * `waitsFor` "turn" and "limit" end by themselves; "person": only thread.queue.steer sends it, because the
   * thread is open elsewhere, bypasses permissions, was interrupted, could not start its Claude, or was woken
   * ten times in a row by comments alone. `why` says which, in French.
   */
  news: { message: string; at: Iso; waitsFor: "turn" | "limit" | "person"; why: string | null } | null;
}

export interface UsageLimitStop {
  at: Iso;
  /** "5 heures", "7 jours"…; null when Claude did not say. */
  window: string | null;
  /** Null when Claude did not say: only thread.resume goes on. To wait until then: thread.mark { snoozedUntil }. */
  resetsAt: Iso | null;
  /** When this app goes on by itself, once per limit; null when it will not. */
  resumesAt: Iso | null;
}

export type GroupId = string;
/** A group lives as long as a thread is in it. */
export interface ThreadGroup { id: GroupId; name: string; createdAt: Iso }

export type PullRequestLink = PullRequestRef & { project: ProjectId };
/** Title and state are read again every quarter of an hour while the issue is open. */
export interface IssueRef { project: ProjectId; number: number; title: string; url: string; state: "open" | "closed" }

export interface PullRequestRef {
  number: number;
  title: string;
  url: string;
  state: "open" | "draft" | "merged" | "closed";
  checks: "passing" | "failing" | "pending" | "none";
}

/** Topic "shell": everything the sidebar needs. */
export interface Shell {
  projects: Project[];
  threads: ThreadSummary[];
  /** Those of the login used last. */
  models: ModelOption[];
  accounts: AccountUsage[];
  settings: Settings;
  groups: ThreadGroup[];
}

export interface ModelOption {
  id: string;
  name: string;
  description: string;
  efforts: Effort[];
  supportsFast: boolean;
}

/** One Claude login (config folder) and what is left of its limits. */
export interface AccountUsage {
  configDir: string;
  name: string;
  email: string | null;
  plan: string | null;
  windows: { id: string; label: string; usedPercent: number; resetsAt: Iso | null }[];
  readAt: Iso | null;
  /** Why account.refresh could not read it, in French; null once it can. */
  problem: string | null;
  /** What this login offers: a project's menu shows those of its `configDir`. */
  models: ModelOption[];
}

/** Topic "thread:<id>": the conversation. `items` holds only those whose rev is above the asked one. */
export interface ThreadDetail {
  summary: ThreadSummary;
  /** Order of every item shown, oldest first. An id missing here was removed. */
  order: string[];
  items: TimelineItem[];
  /** Items older than `order` that `thread.older` can bring in. */
  hasOlder: boolean;
  requests: PendingRequest[];
  queue: QueuedMessage[];
  tasks: AgentTask[];
  subagents: Subagent[];
  /** Oldest first, those that ended while this engine ran included. */
  background: BackgroundWork[];
  /** What the person might say next; gone as soon as something is said. */
  suggestion: string | null;
  context: ContextUsage | null;
  totals: { costUsd: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; durationMs: number; turns: number };
  commands: { name: string; description: string; argumentHint: string }[];
  mcpServers: { name: string; status: string }[];
}

interface ItemBase { id: string; rev: number; at: Iso; turn: string }
export type TimelineItem =
  | (ItemBase & { kind: "user"; text: string; attachments: Attachment[]; /** Written by this app: news of a pull request, or going on after a limit. */ automatic?: "watch" | "resume" | "agent" })
  | (ItemBase & { kind: "assistant"; markdown: string; streaming: boolean })
  | (ItemBase & { kind: "thinking"; text: string; streaming: boolean; durationMs: number | null })
  | (ItemBase & { kind: "tool"; tool: string; title: string; detail: string; status: "running" | "done" | "failed" | "denied"; input: unknown; output: string; diff: FileDiff | null; durationMs: number | null; subagent: string | null })
  | (ItemBase & { kind: "plan"; markdown: string; state: "proposed" | "accepted" | "refused" })
  | (ItemBase & { kind: "turnEnd"; durationMs: number; costUsd: number; files: { path: string; added: number; removed: number }[] })
  | (ItemBase & { kind: "notice"; tone: "info" | "warning" | "error"; text: string });

export interface Attachment { name: string; path: string; kind: "image" | "file" }
export interface FileDiff { path: string; added: number; removed: number; hunks: { header: string; lines: { sign: " " | "+" | "-"; text: string }[] }[] }

export type PendingRequest = {
  id: string;
  /** Subagent.id when a sub-agent asks, null for the main agent. */
  subagent: string | null;
} & (
  | {
      kind: "approval"; tool: string; title: string; detail: string; diff: FileDiff | null; canAlways: boolean;
      /** The whole input, in Claude's order. leftOut: characters not shown, which `value` says too. */
      input: { name: string; value: string; leftOut: number }[];
      /** What "always" grants beyond this one time: "autoriser sans demander Bash(npm test), pour toi, dans ce projet (…)". */
      always: string[];
    }
  | { kind: "question"; questions: { header: string; question: string; multiple: boolean; options: { label: string; description: string; preview: string | null }[] }[] }
  | { kind: "plan"; markdown: string }
  | ({ kind: "trust" } & TrustSheet)
);

/**
 * What Claude would run or obey in a folder the person has not trusted yet; every list may be empty. Files are named
 * from the checkout, or whole when they lie outside. A long command ends with how much of it is not shown.
 */
export interface TrustSheet {
  /** What a yes trusts, with the folders in it: the thread's checkout, or its main checkout when a worktree brings nothing of its own. */
  folder: string;
  /** For a worktree: the files it has otherwise than its main checkout, the reason it is asked about on its own. */
  differs: string[];
  hooks: { event: string; matcher: string; command: string; file: string }[];
  /** Other settings that run a command: apiKeyHelper, statusLine… */
  helpers: { setting: string; command: string; file: string }[];
  /** needsApproval: it stays off after a yes to the folder, unless named in thread.respond `servers` or approved by mcp.approve; false: it starts with the folder. */
  servers: { name: string; /** Or its address. */ command: string; env: string[]; needsApproval: boolean; file: string }[];
  /** "directory": a folder opened beside this one. "mode": the permission mode it asks for. */
  permissions: { effect: "allow" | "ask" | "deny" | "directory" | "mode"; rule: string; file: string }[];
  /** Names of the variables its settings give, never their values. */
  env: string[];
  plugins: string[];
  /** CLAUDE.md and the like, and what they import. */
  instructions: string[];
  /** Skills, commands, agents… of its .claude folder. */
  others: string[];
  unreadable: string[];
}

/** automatic: news of the watched pull request. It is dropped or steered like the others, not edited. */
export interface QueuedMessage { id: string; text: string; attachments: Attachment[]; at: Iso; automatic?: "watch"; /** Claude never got it: thread.queue.steer tries again. */ undelivered?: boolean }
export interface AgentTask { id: string; text: string; state: "pending" | "running" | "done" }
export interface Subagent { id: string; name: string; description: string; state: "running" | "done" | "failed"; startedAt: Iso; endedAt: Iso | null; tokens: number; toolUses: number; lastActivity: string }
/** Ends with its Claude, which leaves about ten minutes after its last turn unless some work still runs. */
export interface BackgroundWork { id: string; kind: "shell" | "monitor"; title: string; command: string; state: "running" | "done" | "failed" | "stopped"; startedAt: Iso; endedAt: Iso | null }
export interface ContextUsage { usedTokens: number; maxTokens: number; percent: number; categories: { name: string; tokens: number; kind: "used" | "deferred" | "buffer" | "free" }[]; autoCompactAt: number | null; readAt: Iso }

export interface Settings {
  defaultModel: string | null;
  defaultEffort: Effort;
  defaultRuntimeMode: RuntimeMode;
  newThreadIn: "checkout" | "worktree";
  worktreesFolder: string;
  settleAfterDays: number | null;
  /** Settle a thread when its pull request is merged or closed. */
  settleWhenMerged: boolean;
  /** Go on at the reset of the usage limit that stopped a thread, unless the thread says otherwise. */
  resumeAtReset: boolean;
  /** Snooze a thread stopped by a usage limit until its reset. */
  snoozeUntilReset: boolean;
  details: { visible: Record<string, boolean>; order: string[] };
  confirmDelete: boolean;
  /** Costs a short request to Claude after each turn. Like fallbackModel, from each thread's next Claude on. */
  suggestNextMessage: boolean;
  /** Takes over while the thread's model is busy or unavailable. */
  fallbackModel: string | null;
  /** 5 to 1440: compacts a thread of 200 000 tokens or more that long after its turn. Past an hour, Claude's cache is gone and it costs the full price. */
  compactIdleAfterMinutes: number | null;
  /** While a Claude of this app works; a closed lid still sleeps. */
  keepAwake: boolean;
  /** 1 to 1440: `git fetch origin` in the projects with a thread not put away. */
  gitFetchMinutes: number | null;
  /** 0 to 50, and 0 to 5. */
  agentThreadsEach: number;
  agentThreadsDepth: number;
}

export interface SyncRequest {
  /** The engine run the revisions come from; another run answers with everything. */
  epoch: string | null;
  topics: Record<string, number>;
}
export interface SyncResponse {
  epoch: string;
  /** Only the topics that moved, each at its new revision. */
  topics: Record<string, { rev: number; full: boolean; value: unknown; error?: string }>;
}

/** Topic "subagent:<thread>/<subagent>" holds one too, read again every two seconds while a view holds it. */
export interface SubagentConversation { subagent: Subagent; items: TimelineItem[] }

/** What a command answers when the views only need it done. */
type Done = null;
export interface GitCommit { hash: string; subject: string; author: string; at: Iso; added: number; removed: number }
export interface GitStatus { branch: string | null; upstream: string | null; ahead: number; behind: number; added: number; removed: number; files: { path: string; state: string; /** Its name before, when renamed. */ from?: string }[] }

/**
 * Every /rpc method: params → result. Each group is one module, `engine/rpc/<group>.js`, exporting
 * `methods(engine)` → { "<group>.<name>": async (params) => result }; server.js merges them.
 */
export interface Rpc {
  // rpc/thread.js
  /** in "pull-request": a worktree on the branch of that pull request of the project, the one already there if any. */
  "thread.create": (p: { /** Without it: a new folder of its own, and no `workspace`. */ project?: ProjectId; text: string; attachments?: string[]; model?: string; effort?: Effort; runtimeMode?: RuntimeMode; interactionMode?: InteractionMode; workspace?: { in: "checkout" } | { in: "worktree"; branch?: string; base?: string; /** ProjectRepository.path; without it, all of them when there are eight at most. */ repositories?: string[] } | { in: "folder"; folder: string } | { in: "pull-request"; number: number } }) => { id: ThreadId };
  "thread.send": (p: { id: ThreadId; text: string; attachments?: string[]; steer?: boolean }) => Done;
  "thread.interrupt": (p: { id: ThreadId }) => Done;
  "thread.respond": (p: { id: ThreadId; request: string; decision: "allow" | "always" | "deny"; answers?: Record<string, string>; message?: string; runtimeMode?: RuntimeMode; servers?: string[] }) => Done;
  "thread.configure": (p: { id: ThreadId; model?: string; effort?: Effort; fast?: boolean; runtimeMode?: RuntimeMode; interactionMode?: InteractionMode }) => Done;
  "thread.queue.edit": (p: { id: ThreadId; message: string; text: string; attachments?: string[] }) => Done;
  "thread.queue.drop": (p: { id: ThreadId; message: string }) => Done;
  "thread.queue.steer": (p: { id: ThreadId; message: string }) => Done;
  /** pinned, settled, snoozedUntil, archived, title: this app's own marks, kept beside the session. */
  "thread.mark": (p: { id: ThreadId; title?: string; pinned?: boolean; settled?: boolean; archived?: boolean; snoozedUntil?: Iso | null; read?: boolean }) => Done;
  /** at: an "assistant" item; without it, the whole conversation. */
  "thread.fork": (p: { id: ThreadId; text?: string; at?: string }) => { id: ThreadId };
  /**
   * message: a "user" item, not the first one; the conversation goes back to before it, and the view
   * puts its text back in the composer. files: also undo what Claude's file tools changed since, only
   * in a worktree where nothing else works. What a command changed stays.
   */
  "thread.rewind": (p: { id: ThreadId; message: string; files?: boolean }) => Done;
  "thread.compact": (p: { id: ThreadId }) => Done;
  /** Refused while Claude works, and when there is nothing to forget. Nothing can be rewound beyond it. */
  "thread.clear": (p: { id: ThreadId }) => Done;
  /** project null: back under its folder's own. */
  "thread.move": (p: { id: ThreadId; project: ProjectId | null }) => Done;
  /** The end of what it wrote, 64 KB at most; leftOut: bytes before it. */
  "thread.background.output": (p: { id: ThreadId; work: string }) => { text: string; leftOut: number };
  "thread.background.stop": (p: { id: ThreadId; work: string }) => Done;
  "thread.stop": (p: { id: ThreadId }) => Done;
  "thread.stopSubagent": (p: { id: ThreadId; subagent: string }) => Done;
  /** Out of every list and search, its marks gone. The transcript and the worktree stay on disk. */
  "thread.delete": (p: { id: ThreadId }) => Done;
  /** turn: TimelineItem.turn. Only what the file tools changed, not what a command did. */
  "thread.turnDiff": (p: { id: ThreadId; turn: string }) => { patch: string };
  "thread.older": (p: { id: ThreadId }) => Done;
  /**
   * Watches the pull request of the thread's branch, or `number` in the thread's project. What is already red
   * or said when it starts is not news. It ends when the pull request does, or the thread is settled by hand,
   * archived or deleted.
   */
  "thread.watch": (p: { id: ThreadId; on: boolean; number?: number }) => PullRequestWatch | null;
  /** null: back to Settings.resumeAtReset. */
  "thread.resumeAtReset": (p: { id: ThreadId; on: boolean | null }) => Done;
  /** Goes on now with a thread stopped by a usage limit. */
  "thread.resume": (p: { id: ThreadId }) => Done;
  /** A new title from what was said, in place of the present one, also one written by hand. */
  "thread.regenerateTitle": (p: { id: ThreadId }) => { title: string };
  /** project: the thread's own, unless said. */
  "thread.linkIssue": (p: { id: ThreadId; number: number; project?: ProjectId }) => IssueRef;
  "thread.unlinkIssue": (p: { id: ThreadId; number: number; project?: ProjectId }) => Done;
  /** A pull request beside the one of its branch. While one is open, the end of another does not settle the thread. */
  "thread.linkPullRequest": (p: { id: ThreadId; number: number; project?: ProjectId }) => PullRequestLink;
  "thread.unlinkPullRequest": (p: { id: ThreadId; number: number; project?: ProjectId }) => Done;
  "thread.subagent": (p: { id: ThreadId; subagent: string }) => SubagentConversation;
  /** Titles, branches, projects, pull requests, then what was said: newest first, about 2.5 s at most. */
  "thread.search": (p: { query: string; project?: ProjectId }) => { threads: ThreadSummary[] };
  "thread.archived": (p: {}) => { threads: ThreadSummary[] };
  // rpc/group.js. A thread is in one group at most; a fork starts in its parent's.
  "group.create": (p: { name: string; threads: ThreadId[] }) => ThreadGroup;
  "group.join": (p: { id: GroupId; threads: ThreadId[] }) => Done;
  "group.leave": (p: { threads: ThreadId[] }) => Done;
  "group.rename": (p: { id: GroupId; name: string }) => ThreadGroup;
  // rpc/account.js. Asks each login, or one, for its limits; costs nothing. One that fails says so in `problem`.
  "account.refresh": (p: { configDir?: string }) => { accounts: AccountUsage[] };
  // rpc/project.js
  "project.add": (p: { folder: string }) => Project;
  "project.change": (p: { id: ProjectId; name?: string; pinned?: boolean; hidden?: boolean; scripts?: Project["scripts"]; /** One of Shell.accounts, for its next threads. */ configDir?: string; /** Only the ones given change. */ defaults?: Partial<ProjectDefaults>; agentTools?: boolean }) => Project;
  /** Looked for one and two levels down. */
  "project.repositories": (p: { id: ProjectId }) => { repositories: ProjectRepository[] };
  /** Answers at once; the topic "clones" tells the rest. parent: the folder it goes in; name: the repository's unless said. */
  "project.clone": (p: { url: string; parent: string; name?: string }) => Clone;
  "project.stopClone": (p: { id: string }) => Done;
  "project.offeredActions": (p: { id: ProjectId }) => { actions: OfferedAction[] };
  /** action: as offered, shown whole to the person first; refused when the repository changed a letter of it since. */
  "project.approveAction": (p: { id: ProjectId; action: OfferedAction }) => Project;
  "project.commands": (p: { id: ProjectId }) => ThreadDetail["commands"];
  "settings.change": (p: Partial<Settings>) => Settings;
  // server.js
  "engine.about": (p: {}) => { pid: number; epoch: string; node: string };
  "engine.stop": (p: {}) => Done;
  // rpc/git.js, all on a thread's or a project's folder
  "git.status": (p: { folder: string }) => { status: GitStatus; pullRequest: PullRequestRef | null };
  /** base: for scope "branch", the default branch otherwise. */
  "git.diff": (p: { folder: string; ignoreSpace?: boolean } & ({ scope: "working" } | { scope: "branch"; base?: string } | { scope: "commit"; commit: string })) => { patch: string };
  /** The commits HEAD has over `base` (the default branch otherwise), newest first, 200 at most. */
  "git.commits": (p: { folder: string; base?: string }) => { base: string; commits: GitCommit[] };
  "git.branches": (p: { folder: string }) => { name: string; worktree: string | null; current: boolean; remote: boolean }[];
  "git.switch": (p: { folder: string; branch: string; create?: boolean }) => Done;
  /** files: paths as git.status gives them; without it, every change. */
  "git.commit": (p: { folder: string; message: string; files?: string[]; push?: boolean }) => Done;
  "git.push": (p: { folder: string }) => Done;
  /** On GitHub and Azure DevOps. base: the branch to merge into, the default one unless said. */
  "git.createPullRequest": (p: { folder: string; title: string; body: string; draft: boolean; base?: string }) => { url: string };
  /** Written by haiku from the diff, for the person to read and change: nothing is committed. files: as in git.commit. Takes seconds. */
  "git.draftCommit": (p: { folder: string; files?: string[] }) => { message: string };
  /** The same for the branch's pull request; nothing is sent. */
  "git.draftPullRequest": (p: { folder: string; base?: string }) => { title: string; body: string };
  // rpc/files.js, rpc/forge.js, rpc/usage.js, rpc/schedule.js, rpc/machine.js, rpc/workflow.js, rpc/worktree.js, rpc/mcp.js: each adds its
  // own types and signatures in engine/protocol/<group>.d.ts.
}
