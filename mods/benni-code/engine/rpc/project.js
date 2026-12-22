// Projects and settings (Rpc in protocol.d.ts).

import { Clones } from "../clones.js";
import { offeredActions, withApproved } from "../project-actions.js";
import { repositoriesOf } from "../repositories.js";

export const methods = ({ projects, settings, accounts, threads, topics, registerTopic, onStop }) => {
  const shown = async (change) => { const result = await change; threads.publish(); topics.moved("shell"); return result; };
  const clones = new Clones({ cloned: (folder) => shown(projects.add(folder, accounts.dirs[0])), changed: () => topics.moved("clones") });
  registerTopic("clones", { read: () => ({ clones: clones.list() }) });
  onStop(() => clones.stopAll());
  return {
    "project.clone": async (params) => { await threads.ready; return clones.start(params); },
    "project.stopClone": async ({ id }) => { clones.stop(id); return null; },
    "project.repositories": async ({ id }) => ({ repositories: await repositoriesOf(projects.get(id).folder) }),
    "project.offeredActions": async ({ id }) => ({ actions: await offeredActions(projects.get(id)) }),
    "project.approveAction": async ({ id, action }) => shown(projects.change(id, { scripts: await withApproved(projects.get(id), action) })),
    "project.add": async ({ folder }) => { await threads.ready; return shown(projects.add(folder, accounts.dirs[0])); },
    "project.change": async ({ id, ...change }) => {
      await threads.ready;
      if (change.configDir !== undefined && !accounts.dirs.includes(change.configDir)) throw new Error("Compte inconnu");
      const project = await shown(projects.change(id, change));
      if (change.agentTools !== undefined) await threads.stopIdleOf(id);
      return project;
    },
    "project.commands": async ({ id }) => accounts.commands(projects.get(id).configDir),
    "settings.change": async (change) => { await threads.ready; return shown(settings.change(change)); },
  };
};
