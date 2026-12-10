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

/** A new conversation with the session id the task keeps; `space.new`'s `task` is appended to it. */
export const newSessionArgv = (sessionId, tab) => viaLoginShell(["--session-id", sessionId, "-n", tab]);

/** The task's conversation again. */
export const resumeArgv = (sessionId) => viaLoginShell(["--resume", sessionId]);

/**
 * Claude's first message: the project's context file, then the brief, then the issue's link when
 * the brief does not hold it. The contract's instructions come from the SessionStart hook, never
 * from here. It starts with a heading, so it never starts with a dash; with a skill ("/fix"), with
 * that skill then a space, so Claude runs it on the rest.
 */
export function primingMessage({ projectName = "", context = "", brief = "", issueUrl = "", skill = "" }) {
  const parts = [];
  const contextText = String(context ?? "").trim();
  if (contextText) parts.push(`Contexte du projet${projectName ? ` ${projectName}` : ""} :\n${contextText}`);
  parts.push(`Tâche :\n${String(brief ?? "").trim()}`);
  if (issueUrl && !String(brief ?? "").includes(issueUrl)) parts.push(`Issue : ${issueUrl}`);
  const message = parts.join("\n\n");
  return skill ? `${skill} ${message}` : message;
}

/** Repeated from benni-routines store.js: a version 4 uuid. */
export function randomUuid() {
  const hex = [...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
