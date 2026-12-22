// What can be cleaned up among the projects' worktrees (protocol/worktree.d.ts).

import { Worktrees } from "../worktrees.js";

export const methods = ({ projects, threads, pullRounds, problem }) => {
  const worktrees = new Worktrees({
    projects, threads, mergedHead: (checkout) => pullRounds.mergedHead(checkout),
    // A forge that does not answer leaves these pull requests unknown, which removes nothing.
    readPullRequests: (checkouts) => pullRounds.readPullRequests(checkouts.filter(({ project }) => pullRounds.isHosted(project))).catch((error) => problem(error, "worktrees")),
  });
  return {
    "worktree.report": async (params) => { await threads.ready; return worktrees.report(params); },
    "worktree.remove": async (params) => { await threads.ready; return worktrees.remove(params); },
  };
};
