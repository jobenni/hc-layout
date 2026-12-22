// Whether a Claude may start in a folder. `claude -p` runs a folder's hooks and its `.mcp.json` servers without a
// question, where interactive Claude asks first: this app asks in its place, once per folder and login.
//
// A folder is trusted when the person said so to Claude Code or here, for it or for a folder above it, up to the
// git checkout it is in: a repository inside a trusted folder is asked about on its own. A worktree follows its main
// checkout when it brings no different startup file. As with Claude, what changes in a folder once trusted is not
// asked about again, and a `.mcp.json` server needs a yes of its own.

import { EventEmitter } from "node:events";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { readdir, realpath } from "node:fs/promises";
import { STATE_FOLDER, readJson, statePath, writeJson } from "./files.js";
import { SCRATCH_FOLDER } from "./projects.js";
import { claudeFolderOf, foldersAbove } from "./claude-config/claude-folder.js";
import { foldersTrustedInClaude, sameSpelling, serversBroughtBy, serversHeldBack } from "./claude-config/config-files.js";
import { startupFilesBrought, startupFilesBroughtAtTop } from "./startup-files.js";
import { startupSheet } from "./startup-sheet.js";

const TRUST_FILE = statePath("trust.json");
const REPOSITORIES_DEEP = 2;

/** Where a Claude may start, and the only way to start one (claude.js). Made here alone. */
class TrustedPlace {
  /** heldBack: the `.mcp.json` servers this Claude must not start, [{ name, state }]. */
  constructor({ folder, configDir, heldBack = [] }) {
    Object.assign(this, { folder, configDir, heldBack });
    Object.freeze(this);
  }
}
export const isTrustedPlace = (place) => place instanceof TrustedPlace;

/** The engine's own folder, for the Claudes that run nothing of a project: a title, a draft, an account's limits. */
export const ownPlace = (configDir) => new TrustedPlace({ folder: STATE_FOLDER, configDir });

/**
 * question: { asked: { folder, configDir }, subject: the folder a yes would trust, sheet: what Claude would run or
 * obey there (startup-sheet.js) }.
 */
export class Untrusted extends Error {
  constructor(question) {
    super(`Tu n'as pas encore dit si tu fais confiance à ce dossier : ${question.subject}. Ouvre-y un thread pour répondre.`);
    this.question = question;
  }
}

const homeAndAbove = new Set(foldersAbove(homedir()).map(sameSpelling));

/** Worktrees laid side by side in a plain folder, by their path in it. */
async function checkoutsIn(folder, deep = REPOSITORIES_DEEP, path = "") {
  const entries = await readdir(join(folder, path), { withFileTypes: true });
  if (path && entries.some(({ name }) => name === ".git")) return [path];
  if (deep === 0) return [];
  const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."));
  return (await Promise.all(folders.map(({ name }) => checkoutsIn(folder, deep - 1, join(path, name))))).flat();
}

/** Events: allowed (a folder is now trusted). */
export class FolderTrust extends EventEmitter {
  /** Login → folder → { trustedAt, follows: the main checkout it is trusted with, servers: names approved here }. */
  records = {};
  writing = Promise.resolve();

  /** laidOutAs(folder) → the project folder this app laid a folder of worktrees out as, or null. */
  constructor({ laidOutAs = () => null } = {}) {
    super();
    this.laidOutAs = laidOutAs;
  }

  async load() {
    this.records = await readJson(TRUST_FILE, {});
  }

  /** → a TrustedPlace; throws Untrusted, with what to ask the person. */
  async place({ folder, configDir }) {
    const at = await this.locate(folder);
    const verdict = await this.judge(at, configDir);
    if (!verdict.isTrusted) throw new Untrusted({ asked: { folder, configDir }, subject: verdict.subject, sheet: await this.sheetOf(at, configDir, verdict) });
    return new TrustedPlace({ folder, configDir, heldBack: await serversHeldBack(at, configDir, this.approvedServers(at, configDir)) });
  }

  async locate(folder) {
    const at = await claudeFolderOf(folder);
    return { ...at, original: at.main ?? (at.top ? null : this.laidOutAs(folder) ?? this.laidOutAs(at.folder)) };
  }

  isTrusted(where) {
    return this.place(where).then(() => true, (error) => { if (error instanceof Untrusted) return false; throw error; });
  }

  recordOf(folder, configDir) {
    return this.records[configDir]?.[sameSpelling(folder)] ?? {};
  }

  // ── Judging ─────────────────────────────────────────────────────────────────────────────────

  /** → { isTrusted, subject: what to ask about, brings: what a worktree has that its main checkout has not }. */
  async judge(at, configDir) {
    const inClaude = await foldersTrustedInClaude(configDir);
    const isSaid = (folder) => inClaude.has(sameSpelling(folder)) || this.isSaidHere(folder, configDir, inClaude);
    const { folder, above, top, original } = at;
    const within = top ? above.slice(0, above.indexOf(top) + 1) : above;
    // A yes given here for the home folder is for it alone: whatever is downloaded lies below.
    const isPassedDown = (one) => one === folder || inClaude.has(sameSpelling(one)) || !homeAndAbove.has(sameSpelling(one));
    const scratch = await realpath(SCRATCH_FOLDER).catch(() => SCRATCH_FOLDER);
    if (within.some((one) => dirname(one) === scratch || (isPassedDown(one) && isSaid(one)))) return { isTrusted: true };
    const own = top ?? folder;
    if (!original) return { isTrusted: false, subject: own, brings: [] };
    const brings = await this.broughtBy(at);
    if (brings.length > 0) return { isTrusted: false, subject: own, brings };
    if (!isSaid(original)) return { isTrusted: false, subject: original, brings };
    await this.note(own, configDir, { trustedAt: new Date().toISOString(), follows: original });
    return { isTrusted: true };
  }

  isSaidHere(folder, configDir, inClaude) {
    const { trustedAt, follows } = this.recordOf(folder, configDir);
    if (!trustedAt) return false;
    return !follows || inClaude.has(sameSpelling(follows)) || this.isSaidHere(follows, configDir, inClaude);
  }

  async broughtBy({ folder, top, main, original }) {
    if (main) return startupFilesBrought(top, main);
    const inside = await Promise.all((await checkoutsIn(folder)).map(async (path) => {
      const { top: worktree, main: itsMain } = await claudeFolderOf(join(folder, path));
      return itsMain ? (await startupFilesBrought(worktree, itsMain)).map((file) => join(path, file)) : [path];
    }));
    return [...await startupFilesBroughtAtTop(folder, original), ...inside.flat()];
  }

  async sheetOf(at, configDir, { subject, brings }) {
    const heldBack = await serversHeldBack(at, configDir, this.approvedServers(at, configDir)).catch(() => []);
    return { folder: subject, differs: brings, ...await startupSheet(at, new Set(heldBack.map(({ name }) => name))) };
  }

  // ── What the person says ────────────────────────────────────────────────────────────────────

  /** Yes to what was shown, to the letter. servers: those of `.mcp.json` approved with it. → null, or the question as it is now. */
  async allow({ asked, subject, sheet }, servers = []) {
    const now = await this.place(asked).then(() => null, (error) => { if (error instanceof Untrusted) return error.question; throw error; });
    if (now && JSON.stringify([now.subject, now.sheet]) !== JSON.stringify([subject, sheet])) return now;
    if (now) await this.note(subject, asked.configDir, { trustedAt: new Date().toISOString(), follows: undefined });
    for (const name of servers) await this.approveServer(asked, name, true);
    this.emit("allowed");
    return null;
  }

  approvedServers(at, configDir) {
    return this.recordOf(this.ownerOf(at), configDir).servers ?? [];
  }

  /** As Claude files its approvals: one list for a checkout and its worktrees. */
  ownerOf({ original, top, folder }) {
    return original ?? top ?? folder;
  }

  async approveServer({ folder, configDir }, name, isApproved) {
    const at = await this.locate(folder);
    if (isApproved && !(await serversBroughtBy(at)).some((server) => server.name === name)) throw new Error("Aucun .mcp.json n'apporte ce serveur");
    const others = this.approvedServers(at, configDir).filter((known) => known !== name);
    await this.note(this.ownerOf(at), configDir, { servers: isApproved ? [...others, name] : others });
  }

  note(folder, configDir, change) {
    const records = this.records[configDir] ??= {};
    records[sameSpelling(folder)] = { ...records[sameSpelling(folder)], ...change };
    const written = this.writing.then(() => writeJson(TRUST_FILE, this.records));
    this.writing = written.catch(() => {});
    return written;
  }
}
