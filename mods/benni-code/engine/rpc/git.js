// Git on a thread's or a project's folder (Rpc in protocol.d.ts).

import * as git from "../git.js";
import { ifGiven, oneOf, yesOrNo } from "../checked.js";
import { Drafts } from "../drafts.js";
import { forgeOf } from "../forge/forge.js";

const PULL_REQUEST_FRESH_MS = 60000;
const DONE = null;
const SCOPES = ["working", "branch", "commit"];
const isWorking = ({ kind, activity }) => ["starting", "working", "compacting", "waiting"].includes(kind) || (kind === "elsewhere" && activity !== "idle");

export const methods = (engine) => {
  const { threads, projects, accounts, problem } = engine;
  const drafts = new Drafts({ configDirOf: async (folder) => (await projects.folderOf(folder)).project.configDir ?? accounts.dirs[0] });
  const asked = new Map();

  /** The forge is slow: past the first time, the last answer comes at once and a new one is asked. */
  async function pullRequestOf(folder, branch) {
    if (!branch) return null;
    const { project } = await projects.folderOf(folder);
    if (project.repository?.host !== "github") return threads.pullRequestOf({ folder, branch });
    const key = `${folder}\n${branch}`;
    const last = asked.get(key);
    if (last && Date.now() - last.at < PULL_REQUEST_FRESH_MS) return last.answer;
    const answer = forgeOf(engine).checkoutPulls.read({ projectFolder: project.folder, folder }).then((ref) => { threads.knowPullRequest({ folder, branch }, ref); return ref; }, (error) => {
      // GitHub that does not answer says nothing of the pull request: the one already known stays.
      problem(error, "pull request");
      return threads.pullRequestOf({ folder, branch });
    });
    asked.set(key, { at: Date.now(), answer });
    return last ? last.answer : answer;
  }

  const afterChange = (folder) => { for (const key of asked.keys()) if (key.startsWith(`${folder}\n`)) asked.delete(key); return DONE; };

  return {
    "git.status": async ({ folder }) => {
      const status = await git.gitStatus(folder);
      return { status, pullRequest: await pullRequestOf(folder, status.branch) };
    },
    "git.diff": async ({ folder, ...options }) => { oneOf(options.scope, SCOPES, "Portée"); return ({ patch: await git.gitDiff(folder, options) }); },
    "git.commits": ({ folder, base }) => git.branchCommits(folder, base),
    "git.branches": ({ folder }) => git.branches(folder),
    "git.switch": async ({ folder, branch, create }) => {
      ifGiven(create, yesOrNo, "Nouvelle branche");
      const running = threads.list().find((thread) => thread.folder === folder && isWorking(thread.status));
      if (running) throw new Error(`« ${running.title} » travaille dans ce dossier : attends qu'il ait fini pour changer de branche.`);
      await (create ? git.createBranch : git.switchBranch)(folder, branch);
      return DONE;
    },
    "git.commit": async ({ folder, message, files, push }) => {
      ifGiven(push, yesOrNo, "Envoi");
      if (files !== undefined && !Array.isArray(files)) throw new Error("Fichiers à enregistrer : une liste est attendue");
      await git.commit(folder, message, files);
      if (push) await git.push(folder);
      return afterChange(folder);
    },
    "git.push": async ({ folder }) => { await git.push(folder); return afterChange(folder); },
    "git.draftCommit": (params) => drafts.commit(params),
    "git.draftPullRequest": (params) => drafts.pullRequest(params),
    "git.createPullRequest": async ({ folder, ...request }) => {
      ifGiven(request.draft, yesOrNo, "Brouillon");
      const { project } = await projects.folderOf(folder);
      await git.push(folder);
      const onAzure = async () => forgeOf(engine).write("pulls", "create", { project: project.id, headBranch: await git.currentBranch(folder), baseBranch: request.base, title: request.title, body: request.body, draft: request.draft });
      const url = project.repository?.host === "azure" ? (await onAzure()).url : await forgeOf(engine).checkoutPulls.create({ projectFolder: project.folder, folder }, request);
      afterChange(folder);
      return { url };
    },
  };
};
