// This Mac: its load, the dev servers, editors and terminals of a project (protocol/machine.d.ts).

import { machineLoad } from "../tools/machine-load.js";
import { devServers, stopServer } from "../tools/servers.js";
import { installedEditors, openInEditor } from "../tools/editors.js";
import { Terminals } from "../tools/terminals.js";
import { watchedTopic } from "../tools/watched-topic.js";

const done = (action) => async (params) => { await action(params); return null; };

export function methods(engine) {
  const terminals = new Terminals();
  const places = async () => {
    await engine.threads.ready;
    return [...engine.projects.list().map(({ id, folder }) => ({ folder, project: id })), ...engine.threads.list({ archived: false }).map(({ folder, project }) => ({ folder, project }))];
  };
  const serversOf = async (folder) => ({ servers: await devServers({ places: await places(), folder }) });
  const startings = new Map();
  // Two quick clicks on the same script wait for the same start.
  const startScript = ({ project, script, folder }) => {
    const key = [project, script, folder].join("\0");
    if (!startings.has(key)) startings.set(key, terminals.startScript(engine.projects.get(project), script, folder).finally(() => startings.delete(key)));
    return startings.get(key);
  };
  engine.terminals = { startScript, endScripts: (project, scripts, folder) => terminals.endScripts(engine.projects.get(project), scripts, folder) };
  watchedTopic(engine, "machine", { everyMs: 5000, read: machineLoad });
  watchedTopic(engine, "servers:", { everyMs: 4000, read: serversOf });
  watchedTopic(engine, "terminals:", { everyMs: 3000, read: async (folder) => ({ terminals: await terminals.list(folder) }) });
  return {
    "machine.load": machineLoad,
    "machine.servers": ({ folder }) => serversOf(folder),
    "machine.stopServer": async ({ pid, port }) => stopServer({ pid, port, places: await places() }),
    "machine.editors": async () => ({ editors: await installedEditors() }),
    "machine.open": done(openInEditor),
    "machine.terminals": async ({ folder }) => ({ terminals: await terminals.list(folder) }),
    "machine.startTerminal": ({ folder, command }) => terminals.start(folder, { command }),
    "machine.endTerminal": done(({ address }) => terminals.end(address)),
    "machine.scripts": async ({ project, folder }) => ({ scripts: await terminals.scripts(engine.projects.get(project), folder) }),
    "machine.startScript": startScript,
  };
}
