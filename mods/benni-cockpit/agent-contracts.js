// Where a machine's contract files are and how they are read for its live agents: each terminal's
// session (its `session=<id>` label, else the hook's terminals/<id>.json), then that session's
// title, steps, report and question. The machine's files come through an injected reader:
//   readFiles(paths) -> { [path]: text, null when absent, or an Error when unreadable }
// which throws when the machine cannot be read at all.

import { readTitle, readChecklist, readReport, readAsk, readBinding, isSafeId } from "./contract.js";

const CONTRACT_KINDS = ["title", "steps", "report", "ask"];
const KIND_FOLDERS = { title: "titles", steps: "steps", report: "reports", ask: "asks" };

export const contractFolder = (appDir) => `${appDir}/benni/cockpit`;
export const bindingPath = (folder, terminal) => `${folder}/terminals/${terminal}.json`;
const contractPath = (folder, kind, sessionId) => `${folder}/${KIND_FOLDERS[kind]}/${sessionId}.md`;

/**
 * The `session=<id>` label the hook puts on its terminal, from a terminals() entry. Its shape is not
 * documented: `hc get --json` gives an object, so an object is read, and a list of `k=v` too.
 */
export function sessionLabel(terminal) {
  const labels = terminal?.labels;
  const value = Array.isArray(labels)
    ? labels.find((label) => typeof label === "string" && label.startsWith("session="))?.slice("session=".length)
    : labels?.session;
  return isSafeId(value) ? value : null;
}

/** A batch from watchFolder(root) matters when it names the root (reload all), a file read or a folder above one. */
export function isBatchRelevant(batch, root, readPaths) {
  return batch.some((changed) => changed === root || readPaths.some((path) => path === changed || path.startsWith(`${changed}/`)));
}

const textOf = (value) => (typeof value === "string" ? value : null);

function sessionFiles(folder, sessionId, texts) {
  const text = (kind) => texts[contractPath(folder, kind, sessionId)];
  const unreadable = CONTRACT_KINDS.map(text).find((value) => value instanceof Error);
  const stepsText = textOf(text("steps"));
  const reportText = textOf(text("report"));
  return {
    title: readTitle(textOf(text("title"))),
    steps: stepsText === null ? null : readChecklist(stepsText),
    report: reportText === null ? null : readReport(reportText),
    ask: readAsk(textOf(text("ask"))),
    readError: unreadable ? unreadable.message : null,
  };
}

const contractPaths = (folder, sessionIds) =>
  [...sessionIds].flatMap((sessionId) => CONTRACT_KINDS.map((kind) => contractPath(folder, kind, sessionId)));

/**
 * terminals: [{ terminal (its bare id on that machine), labelSession }]. knownSessions: { [terminal]:
 * sessionId } from the previous read, so its files come with the bindings in one pass; a session
 * found only now is read in a second pass. announcedSessions: sessions whose question was announced;
 * only their question file is read, so an announcement ends when the file goes, not the terminal.
 * Returns { sessions: { [terminal]: { sessionId, bindingSource } }, files: { [sessionId]: contract },
 * asking: the sessions with a question, live or announced }.
 */
export async function readMachineContract(readFiles, { folder, terminals, knownSessions = {}, announcedSessions = [] }) {
  const expected = new Set(terminals.map(({ terminal, labelSession }) => labelSession ?? knownSessions[terminal]).filter(Boolean));
  const askPaths = announcedSessions.map((sessionId) => contractPath(folder, "ask", sessionId));
  const texts = await readFiles([
    ...new Set([...terminals.map(({ terminal }) => bindingPath(folder, terminal)), ...contractPaths(folder, expected), ...askPaths]),
  ]);
  const sessions = {};
  for (const { terminal, labelSession } of terminals) {
    const binding = readBinding(textOf(texts[bindingPath(folder, terminal)]));
    const sessionId = labelSession ?? binding?.sessionId ?? null;
    sessions[terminal] = { sessionId, bindingSource: binding && binding.sessionId === sessionId ? binding.source : null };
  }
  const found = new Set(Object.values(sessions).map(({ sessionId }) => sessionId).filter(Boolean));
  const late = [...found].filter((sessionId) => !expected.has(sessionId));
  if (late.length > 0) Object.assign(texts, await readFiles(contractPaths(folder, late)));
  const files = {};
  for (const sessionId of found) files[sessionId] = sessionFiles(folder, sessionId, texts);
  const asking = new Set(Object.keys(files).filter((sessionId) => files[sessionId].ask !== null));
  for (const sessionId of announcedSessions) {
    if (readAsk(textOf(texts[contractPath(folder, "ask", sessionId)])) !== null) asking.add(sessionId);
  }
  return { sessions, files, asking: [...asking] };
}
