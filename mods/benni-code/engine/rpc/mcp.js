// MCP servers and remembered approvals (protocol/mcp.d.ts).

import { yesOrNo } from "../checked.js";
import { listApprovals, revokeApproval } from "../claude-config/approvals.js";
import { addServer, changeServer, enableServer, listServers, removeServer } from "../claude-config/mcp-servers.js";

const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

export const methods = (engine) => {
  const { projects, accounts, threads, trust } = engine;
  const whereOf = async ({ project, configDir }) => {
    await threads.ready;
    if (configDir !== undefined && !accounts.dirs.includes(configDir)) throw new Error("Compte inconnu");
    const known = projects.get(project);
    return { folder: known.folder, configDir: configDir ?? known.configDir ?? accounts.dirs[0] };
  };
  /** Claude's own commands read the folder's files too. */
  const placeOf = async (params) => trust.place(await whereOf(params));
  /** Threads that wait for nothing start again with what changed. */
  const changing = (change) => async (params) => { await change(await placeOf(params), params); await threads.stopIdleOf(params.project); return null; };
  return {
    "mcp.servers": async (params) => ({ servers: await listServers(await placeOf(params)) }),
    "mcp.add": changing(addServer),
    "mcp.change": changing(changeServer),
    "mcp.remove": changing(removeServer),
    "mcp.enable": async (params) => {
      yesOrNo(params.enabled, "Serveur actif");
      const place = await placeOf(params);
      await enableServer(place, params, threads.runningIn(params.project, place.configDir));
      return null;
    },
    "mcp.approve": async (params) => {
      yesOrNo(params.approved, "Serveur approuvé");
      await trust.approveServer(await placeOf(params), params.name, params.approved);
      await threads.stopIdleOf(params.project);
      return null;
    },
    "mcp.signIn": async (params) => {
      const { folder, configDir } = await placeOf(params);
      if (!/^[\w .:@-]{1,100}$/.test(params.name ?? "") || params.name.startsWith("-")) throw new Error("Nom de serveur illisible");
      const { address } = await engine.methods["machine.startTerminal"]({ folder, command: `CLAUDE_CONFIG_DIR=${quoted(configDir)} claude mcp login ${quoted(params.name)}` });
      return { address };
    },
    "approval.list": async (params) => ({ approvals: await listApprovals(await whereOf(params)) }),
    "approval.revoke": async (params) => { await revokeApproval(await whereOf(params), params.id); return null; },
  };
};
