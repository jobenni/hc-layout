// What a launch or a resume gives Herdr and Claude: the worktree folder, the tab name, the argv
// and the priming message. Plain values in and out.

/** Herdr's own rule for New worktree: `<directory>/<repo>/<branch>`, the branch's slashes made dashes. */
export function worktreeFolder(directory, repoName, branch) {
  return `${directory.replace(/\/+$/, "")}/${repoName}/${branch.replaceAll("/", "-")}`;
}

/** Repeated from benni-routines runs.js: claude through the person's own shell, so a `claude`
 *  function or alias in their rc file applies. */
export const CLAUDE_VIA_LOGIN_SHELL = [
  'case "${SHELL##*/}" in',
  '  fish) exec "$SHELL" -c \'claude $argv\' -- "$@" ;;',
  '  bash|zsh) exec "$SHELL" -ic \'claude "$@"\' claude "$@" ;;',
  "esac",
  'exec claude "$@"',
].join("\n");

const viaLoginShell = (claudeArgs) => ["sh", "-c", CLAUDE_VIA_LOGIN_SHELL, "sh", ...claudeArgs];

/** A task's tab, and the space a launch opens for it. */
export const tabName = (taskId, title) => `${taskId} · ${title}`;

// What « + Claude » offers, as Routines does (benni-routines store.js): "" leaves the flag to claude's default.
export const LAUNCH_MODELS = [
  { id: "", label: "Défaut" },
  { id: "haiku", label: "Haiku" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
  { id: "fable", label: "Fable" },
];
// From `claude --help`: --effort low|medium|high|xhigh|max.
export const LAUNCH_EFFORTS = [
  { id: "", label: "Défaut" },
  { id: "low", label: "low" },
  { id: "medium", label: "medium" },
  { id: "high", label: "high" },
  { id: "xhigh", label: "xhigh" },
  { id: "max", label: "max" },
];

/** The model and effort a request or a task names, each "" unless it is one claude knows. */
export function claudeChoice(choice) {
  const known = (list, id) => (list.some((option) => option.id && option.id === id) ? id : "");
  return { model: known(LAUNCH_MODELS, choice?.model), effort: known(LAUNCH_EFFORTS, choice?.effort) };
}

function choiceArgs(choice) {
  const { model, effort } = claudeChoice(choice);
  return [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])];
}

/** A new conversation with the session id the task keeps; `space.new`'s `task` is appended to it. */
export const newSessionArgv = (sessionId, tab, choice = {}) => viaLoginShell(["--session-id", sessionId, "-n", tab, ...choiceArgs(choice)]);

/** The task's conversation again, on the model and effort it was launched with. */
export const resumeArgv = (sessionId, choice = {}) => viaLoginShell(["--resume", sessionId, ...choiceArgs(choice)]);

/**
 * Claude's first message: the project's context file, then the brief, then the issue's link when
 * the brief does not hold it. The contract's instructions come from the SessionStart hook, never
 * from here. A leading space keeps a brief that starts with a dash from being read as an option;
 * with a skill ("/fix"), it starts with that skill then a space, so Claude runs it on the rest.
 */
export function primingMessage({ projectName = "", context = "", brief = "", issueUrl = "", skill = "" }) {
  const parts = [];
  const contextText = String(context ?? "").trim();
  if (contextText) parts.push(`Contexte du projet${projectName ? ` ${projectName}` : ""} :\n${contextText}`);
  parts.push(String(brief ?? "").trim());
  if (issueUrl && !String(brief ?? "").includes(issueUrl)) parts.push(`Issue : ${issueUrl}`);
  const message = parts.join("\n\n");
  if (skill) return `${skill} ${message}`;
  return message.startsWith("-") ? ` ${message}` : message;
}

/** Repeated from benni-routines store.js: a version 4 uuid. */
export function randomUuid() {
  const hex = [...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
