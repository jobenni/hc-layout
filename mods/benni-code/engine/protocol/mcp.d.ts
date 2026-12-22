// The MCP servers Claude has in a project, for one login, and the approvals it remembers. No header, token,
// environment value, argument or address path ever crosses this wire: only names.

import type { ProjectId } from "../protocol.d.ts";

/** user: every project of the login. local: the person, in this project. project: shared by the repository (.mcp.json). */
export type McpScope = "user" | "local" | "project";

export interface McpServer {
  name: string;
  /** "other": a plugin, the organisation or claude.ai gives it; it can be turned off, not changed. */
  scope: McpScope | "other";
  /**
   * "unapproved": the repository brings it and nobody approved it: it starts nowhere before mcp.approve. "pending": still starting after 12 s.
   */
  state: "connected" | "failed" | "needs-sign-in" | "disabled" | "pending" | "unapproved";
  transport: "stdio" | "http" | "sse" | "other";
  /** The program's name, or the server's host. */
  place: string;
  /** Null until it is connected. */
  tools: number | null;
  headers: string[];
  env: string[];
}

export type McpDefinition =
  | { transport: "stdio"; command: string; args?: string[]; /** null in mcp.change: the value it has now. */ env?: Record<string, string | null> }
  | { transport: "http" | "sse"; url: string; headers?: Record<string, string | null> };

/** configDir: one of Shell.accounts; the project's own unless said. */
/** Every method of a server fails while the folder is not trusted (PendingRequest "trust"). */
interface McpPlace { project: ProjectId; configDir?: string }

export interface RememberedApproval {
  id: string;
  /** "Bash(npm test)"; what looks like a secret in it is replaced by •••. */
  rule: string;
  /** user: every project of the login. project: .claude/settings.json, shared. local: .claude/settings.local.json. */
  scope: McpScope;
}

export interface McpRpc {
  /** Takes a few seconds: a Claude starts these servers to know their state. */
  "mcp.servers": (p: McpPlace) => { servers: McpServer[] };
  /** Refused when the name is taken in that scope. Idle threads of the project have it at their next message. */
  "mcp.add": (p: McpPlace & { name: string; scope: McpScope; server: McpDefinition }) => null;
  /** Replaces the whole definition; a null header or variable keeps its present value; headers only while the host stays the same. */
  "mcp.change": (p: McpPlace & { name: string; scope: McpScope; server: McpDefinition }) => null;
  "mcp.remove": (p: McpPlace & { name: string; scope: McpScope }) => null;
  /** For this project only, also in its running threads. */
  "mcp.enable": (p: McpPlace & { name: string; enabled: boolean }) => null;
  /** Only for a server of a `.mcp.json`. Approved here, not in Claude Code's files. Idle threads have it at their next message. */
  "mcp.approve": (p: McpPlace & { name: string; approved: boolean }) => null;
  /** Signs in to it, in a terminal: its address in hc. */
  "mcp.signIn": (p: McpPlace & { name: string }) => { address: string };

  "approval.list": (p: McpPlace) => { approvals: RememberedApproval[] };
  "approval.revoke": (p: McpPlace & { id: string }) => null;
}
