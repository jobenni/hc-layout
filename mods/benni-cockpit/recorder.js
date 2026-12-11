// The worker's recording chains: reads the day's agenda, captures a meeting with ffmpeg in its own
// hc terminal, transcribes it with whisper-cli (one at a time), drafts the fiche with `claude -p`,
// writes it into the artefact with an interactive Claude session in its own hc terminal (the
// claude-artifacts server is not loaded in `claude -p`), and deletes every file once it is no
// longer needed. Requests come
// through shared("benni.cockpit.requests") (kinds "record-…"); the state is published in
// shared("benni.cockpit.recording") and shared("benni.cockpit.agenda"). Neither ever holds a
// transcript or a fiche: those stay in the chain's folder.

import { hc, exec, readTextFile, writeTextFile, appHome, home, shared, setShared, notify, window, run } from "herdr";
import { agendaPrompt, parseAgenda, parisDay, agendaAfterRestart, AGENDA_TOOLS } from "./agenda.js";
import { claudePrintCommand, printedResult } from "./claude-print.js";
import {
  recordingConfigOf, audioDevicesOf, captureDevice, LIST_DEVICES_ARGS, captureRunArgs, transcribeRunArgs, runAddressOf,
  terminalOutcomeOf, failureLineOf, keptAtRestart, forgetCommands, killLeftNothingRunning,
} from "./capture.js";
import { consigneOf, fichePrompt, ficheText, writePrompt, parseWriteResult, WRITE_TOOLS, COCKPIT_ARTIFACT } from "./fiche.js";
import { writeSessionRunArgs, writeSessionVerdict, writeSessionForgetCommand } from "./claude-session.js";
import {
  startRecording, captureStarted, stopRecording, recordingEnded, transcribeCaptured, nextToTranscribe, startTranscription,
  transcribed, transcriptionFailed, drafted, draftFailed, validate, sent, writeFailed, writeStarted, writeAwaitsApproval, retry, markSent, abandon, afterRestart,
  chainsSignal, writeKey, chainNotice,
} from "./recording.js";
import { CHAIN_FILES, RECORDINGS_FOLDER, chainFolder, chainFile, prepareChainFolder, deleteAudio, deleteChainFiles, leftoverChains } from "./recording-files.js";
import { randomUuid } from "./launch-plan.js";

export const RECORDING_KEY = "benni.cockpit.recording";
export const AGENDA_KEY = "benni.cockpit.agenda";
/** The chain the review window shows: written before a toast whose click runs benni-cockpit.review. */
export const REVIEW_KEY = "benni.cockpit.review";

const CLAUDE_TIMEOUT_MS = 600000;
const QUICK_TIMEOUT_MS = 15000;
// A capture that ends this soon after it started did not start: no chain is kept.
const START_FAILURE_MS = 10000;
const STOP_WATCH_S = "10";
// After ctrl+c, then after q, ffmpeg gets this many seconds to close its WAV before the next step.
const STOP_GRACE_S = 5;
// hc get failing this many times in a row: the terminal is gone.
const UNREADABLE_LOOKS = 3;
const OUTCOME_KEPT_MS = 3600000;
const HC_READ_LINES = "200";
const CAPTURE_NOT_STOPPED = "Le terminal de l'enregistrement n'a pas pu être arrêté : réessaie.";

const recordingsRoot = () => `${appHome()}/${RECORDINGS_FOLDER}`;
const benniFile = (name) => `${appHome()}/benni/${name}`;
const messageOf = (error) => String(error?.message ?? error);

async function checked(result, what) {
  const done = await result;
  if (done.code !== 0) throw new Error(`${what} : ${failureLineOf(done.stderr) || failureLineOf(done.stdout) || `code ${done.code}`}`);
  return done;
}

/** recording-files.js' file system, over exec on this computer. */
export const shellFiles = {
  list: async (folder) => (await checked(exec("sh", ["-c", 'cd "$1" 2>/dev/null || exit 0; ls -A', "sh", folder]), "lecture du dossier")).stdout
    .split("\n").filter(Boolean),
  remove: (path) => checked(exec("rm", ["-f", path]), "suppression"),
  removeFolder: (folder) => checked(exec("sh", ["-c", '[ -d "$1" ] || exit 0; rmdir "$1"', "sh", folder]), "suppression du dossier"),
  makeFolder: (folder) => checked(exec("mkdir", ["-p", folder]), "création du dossier"),
};

async function terminalOutcome(address) {
  const got = await hc(["get", address, "--json"]).catch(() => null);
  return got?.code === 0 ? terminalOutcomeOf(got.stdout) : null;
}

async function terminalOutput(address) {
  const read = await hc(["read", address, "--lines", HC_READ_LINES]).catch(() => null);
  return read?.code === 0 ? read.stdout : "";
}

/**
 * Lets go of a chain's terminal (forgetCommands): only removed when `outcome` says it finished, else
 * killed first. False when the kill may have left it running: the chain then keeps it and watches on.
 */
async function forgetTerminal(address, outcome) {
  if (!address) return true;
  for (const args of forgetCommands(address, outcome)) {
    const result = await hc(args).catch(() => null);
    if (args[0] === "kill" && !killLeftNothingRunning(result)) return false;
  }
  return true;
}

/** Erases a finished write session's conversation from cc-synovo's config; a failure is only logged. */
async function forgetWriteSession(sessionId) {
  if (!sessionId) return;
  try {
    const [program, args] = writeSessionForgetCommand(home(), sessionId);
    await checked(exec(program, args, { timeout: QUICK_TIMEOUT_MS }), "effacement de la conversation");
  } catch (error) {
    console.log(`benni-cockpit: conversation de l'envoi ${sessionId} : ${messageOf(error)}`);
  }
}

/** Whether the terminal still runs after up to `seconds` one-second looks. */
async function stillLiveAfter(address, seconds) {
  for (let look = 0; look < seconds; look++) {
    if (!(await terminalOutcome(address))?.live) return false;
    await exec("sleep", ["1"]).catch(() => null);
  }
  return Boolean((await terminalOutcome(address))?.live);
}

export class Recorder {
  /** onChange(): the chains changed (the worker then publishes its signal). */
  constructor({ onChange = () => {} } = {}) {
    this.onChange = onChange;
    const state = shared(RECORDING_KEY);
    this.chains = Array.isArray(state?.chains) ? state.chains : [];
    this.leftovers = [];
    this.outcomes = state?.outcomes && typeof state.outcomes === "object" ? state.outcomes : {};
    this.started = false;
    this.stopping = new Set(); // chain ids whose capture is being stopped or abandoned
    this.drafting = new Set(); // chain ids whose draft runs in this worker
    this.startingTranscription = false;
    this.unreadableLooks = new Map(); // chain id -> hc get failures in a row
    this.writing = new Set();
    this.approvalShown = new Set(); // write session ids whose db_write question was shown to Johan
    this.watching = false;
    this.readingAgenda = false;
  }

  /** What the tab bar's signal carries. */
  signalChains() {
    return chainsSignal(this.chains);
  }

  publish() {
    const now = Date.now();
    this.outcomes = Object.fromEntries(Object.entries(this.outcomes).filter(([, outcome]) => now - (outcome?.at ?? 0) < OUTCOME_KEPT_MS));
    const next = { chains: this.chains, leftovers: this.leftovers, outcomes: this.outcomes };
    if (JSON.stringify(shared(RECORDING_KEY) ?? null) !== JSON.stringify(next)) setShared(RECORDING_KEY, next);
    this.onChange();
  }

  /** Applies `step(chains)` to the current chains; false (and nothing changed) when it does not apply. */
  change(step) {
    try {
      this.chains = step(this.chains);
      this.publish();
      return true;
    } catch (error) {
      console.log(`benni-cockpit: enregistrement : ${messageOf(error)}`);
      return false;
    }
  }

  chain(id) {
    return this.chains.find((chain) => chain.id === id) ?? null;
  }

  outcome(request, state, error = "", chainId = null) {
    this.outcomes = { ...this.outcomes, [request.id]: { kind: request.kind, state, error, chainId, at: Date.now() } };
    this.publish();
  }

  async config() {
    return recordingConfigOf(await readTextFile(benniFile("recording.json")), home());
  }

  /**
   * At the worker's start: captures and transcriptions whose hc terminal still lives, or can't be
   * read yet (watch() then decides), go on, the others resume (recording.js afterRestart), and
   * folders no chain owns are listed.
   */
  async startUp() {
    if (this.started) return;
    this.started = true;
    const agenda = shared(AGENDA_KEY);
    if (agendaAfterRestart(agenda) !== agenda) setShared(AGENDA_KEY, agendaAfterRestart(agenda));
    const live = new Set();
    for (const chain of this.chains) {
      if (!chain.terminal) continue;
      const outcome = await terminalOutcome(chain.terminal);
      if (keptAtRestart(outcome)) live.add(chain.terminal);
      else await forgetTerminal(chain.terminal, outcome);
    }
    this.chains = afterRestart(this.chains, live);
    for (const chain of this.chains) {
      if (chain.writeSessionId && chain.state !== "sending") await forgetWriteSession(chain.writeSessionId);
    }
    try {
      this.leftovers = await leftoverChains(shellFiles, recordingsRoot(), new Set(this.chains.map((chain) => chain.id)));
    } catch (error) {
      console.log(`benni-cockpit: dossiers d'enregistrement illisibles : ${messageOf(error)}`);
    }
    this.publish();
    this.pump();
  }

  /** Runs one "record-…" request; every failure ends in its outcome, never in a throw. */
  async run(request) {
    try {
      const chainId = await this.runStep(request);
      this.outcome(request, "done", "", chainId ?? request.chainId ?? null);
    } catch (error) {
      this.outcome(request, "failed", messageOf(error), request.chainId ?? null);
    }
  }

  async runStep(request) {
    const { kind, chainId } = request;
    if (kind === "record-agenda") return this.readAgenda();
    if (kind === "record-start") return this.start(request.meeting, request.source);
    if (kind === "record-stop") return this.stop(chainId);
    if (kind === "record-abandon") return this.abandon(chainId);
    if (kind === "record-transcribe") return this.step(chainId, (chains) => transcribeCaptured(chains, chainId, Date.now()));
    if (kind === "record-retry") return this.retry(chainId);
    if (kind === "record-validate") return this.validate(chainId);
    if (kind === "record-mark-sent") return this.markSent(chainId);
    if (kind === "record-forget-leftover") return this.forgetLeftover(chainId);
    throw new Error(`demande inconnue : ${kind}`);
  }

  step(chainId, step) {
    this.chains = step(this.chains);
    this.publish();
    this.pump();
    return chainId;
  }

  /** Today's meetings (Paris day), read by `claude -p` with the Microsoft 365 connector. */
  async readAgenda() {
    if (this.readingAgenda) return null;
    this.readingAgenda = true;
    const day = parisDay(Date.now());
    const before = shared(AGENDA_KEY);
    const kept = before?.day === day ? before.meetings ?? [] : [];
    setShared(AGENDA_KEY, { day, meetings: kept, state: "reading", error: "", at: before?.at ?? null });
    try {
      const config = await this.config();
      const [program, args] = claudePrintCommand({ prompt: agendaPrompt(day), allowedTools: AGENDA_TOOLS });
      const answer = printedResult(await exec(program, args, { cwd: appHome(), timeout: CLAUDE_TIMEOUT_MS }));
      setShared(AGENDA_KEY, { day, meetings: parseAgenda(answer, day), state: "ready", error: "", at: Date.now() });
    } catch (error) {
      setShared(AGENDA_KEY, { day, meetings: kept, state: "failed", error: messageOf(error), at: before?.at ?? null });
      throw error;
    } finally {
      this.readingAgenda = false;
    }
    return null;
  }

  /** Starts capturing `meeting` from `source`'s device; throws the reason the picker shows. */
  async start(meeting, source) {
    if (window()?.platform !== "macos") throw new Error("L'enregistrement n'existe que sur macOS.");
    if (!meeting?.meetingId || !meeting?.title) throw new Error("Choisis une réunion.");
    const config = await this.config();
    let listing;
    try {
      listing = await exec(config.ffmpeg, LIST_DEVICES_ARGS, { timeout: QUICK_TIMEOUT_MS });
    } catch {
      throw new Error("ffmpeg n'est pas installé. brew install ffmpeg");
    }
    const device = captureDevice(config, source, audioDevicesOf(listing.stderr));
    const id = randomUuid();
    this.chains = startRecording(this.chains, { id, meeting, source }, Date.now());
    this.publish();
    const root = recordingsRoot();
    try {
      await prepareChainFolder(shellFiles, root, id);
      const address = runAddressOf((await hc(captureRunArgs(config, device, chainFolder(root, id), id))).stdout);
      // Stopped or abandoned while ffmpeg was starting: it must not record on.
      if (!this.change((chains) => captureStarted(chains, id, address))) await this.endCapture(address);
    } catch (error) {
      this.change((chains) => abandon(chains, id));
      await deleteChainFiles(shellFiles, root, id).catch(() => {});
      throw new Error(`Enregistrement impossible : ${messageOf(error)}`);
    }
    return id;
  }

  /** Arrêter: ctrl+c, then q, then a kill; the audio is kept and queued for transcription. */
  async stop(chainId) {
    const chain = chainId ? this.chain(chainId) : this.chains.find((candidate) => candidate.state === "recording");
    if (!chain || chain.state !== "recording") return chainId ?? null;
    this.stopping.add(chain.id);
    try {
      // A kill that may have failed keeps the chain recording, its terminal watched: Arrêter can be tried again.
      if (chain.terminal && !(await this.endCapture(chain.terminal))) throw new Error(CAPTURE_NOT_STOPPED);
      this.step(chain.id, (chains) => stopRecording(chains, chain.id, Date.now()));
    } finally {
      this.stopping.delete(chain.id);
    }
    return chain.id;
  }

  /** ctrl+c, then q, then a kill; false when ffmpeg may still record (forgetTerminal). */
  async endCapture(address) {
    await hc(["interrupt", address, "--timeout", STOP_WATCH_S, "--json"]).catch(() => null);
    if (await stillLiveAfter(address, STOP_GRACE_S)) {
      await hc(["keys", address, "q"]).catch(() => null);
      if (await stillLiveAfter(address, STOP_GRACE_S)) await hc(["kill", address]).catch(() => null);
    }
    return forgetTerminal(address, await terminalOutcome(address));
  }

  /** Abandonner: the chain and all its files go, whatever step it was at (not during a write). */
  async abandon(chainId) {
    const chain = this.chain(chainId);
    if (!chain) return chainId;
    abandon(this.chains, chainId); // throws when the chain can't be abandoned now, before anything is killed
    this.stopping.add(chainId);
    try {
      // A kill that may have failed keeps the chain and its terminal: nothing may record on unwatched.
      if (!(await forgetTerminal(chain.terminal, null))) throw new Error(CAPTURE_NOT_STOPPED);
      if (this.chain(chainId)) this.chains = abandon(this.chains, chainId);
      await deleteChainFiles(shellFiles, recordingsRoot(), chainId);
    } finally {
      this.stopping.delete(chainId);
      this.publish();
      this.pump();
    }
    return chainId;
  }

  async retry(chainId) {
    this.step(chainId, (chains) => retry(chains, chainId, Date.now()));
    if (this.chain(chainId)?.state === "sending") await this.write(chainId);
    return chainId;
  }

  /** « Valider et envoyer »: the review window has saved the fiche in draft.md. */
  async validate(chainId) {
    this.step(chainId, (chains) => validate(chains, chainId));
    await this.write(chainId);
    return chainId;
  }

  async markSent(chainId) {
    this.chains = markSent(this.chains, chainId);
    this.publish();
    await deleteChainFiles(shellFiles, recordingsRoot(), chainId);
    return chainId;
  }

  async forgetLeftover(chainId) {
    if (this.chain(chainId)) throw new Error("Cet enregistrement est encore en cours.");
    await deleteChainFiles(shellFiles, recordingsRoot(), chainId);
    this.leftovers = this.leftovers.filter((leftover) => leftover.id !== chainId);
    this.publish();
    return chainId;
  }

  /** Starts the next transcription when none runs, and the drafts no run of this worker owns. */
  pump() {
    const next = this.startingTranscription ? null : nextToTranscribe(this.chains);
    if (next) this.transcribe(next);
    for (const chain of this.chains) {
      if (chain.state === "drafting" && !this.drafting.has(chain.id)) this.draft(chain.id);
    }
  }

  async transcribe(chainId) {
    const root = recordingsRoot();
    this.startingTranscription = true;
    try {
      const config = await this.config();
      const started = await hc(transcribeRunArgs(config, chainFolder(root, chainId), chainId));
      this.change((chains) => startTranscription(chains, chainId, runAddressOf(started.stdout)));
    } catch (error) {
      this.change((chains) => transcriptionFailed(startTranscription(chains, chainId, null), chainId, messageOf(error)));
      this.toast("transcription-failed", chainId);
    } finally {
      this.startingTranscription = false;
    }
    if (this.chain(chainId)?.state !== "transcribing") this.pump();
  }

  /**
   * Every few seconds while a capture, a transcription or a write runs: a capture that ended on its
   * own is interrupted (or dropped when it never started), a finished transcription deletes the
   * audio and starts the draft, a write session that answered or stopped ends the write.
   */
  async watch() {
    if (this.watching) return;
    this.watching = true;
    try {
      for (const chain of this.chains) {
        if (!chain.terminal || this.stopping.has(chain.id)) continue;
        const outcome = await this.lookAt(chain);
        if (!outcome) continue;
        if (chain.state === "recording") await this.watchCapture(chain, outcome);
        else if (chain.state === "transcribing") await this.watchTranscription(chain, outcome);
        else if (chain.state === "sending") await this.watchWrite(chain, outcome);
      }
    } finally {
      this.watching = false;
    }
  }

  /** The chain's terminal as hc sees it; after UNREADABLE_LOOKS failed looks it counts as gone, its state unknown. */
  async lookAt(chain) {
    const outcome = await terminalOutcome(chain.terminal);
    if (outcome) {
      this.unreadableLooks.delete(chain.id);
      return outcome;
    }
    const looks = (this.unreadableLooks.get(chain.id) ?? 0) + 1;
    this.unreadableLooks.set(chain.id, looks);
    if (looks < UNREADABLE_LOOKS) return null;
    this.unreadableLooks.delete(chain.id);
    return { live: false, exitCode: null, reason: "gone", unreadable: true };
  }

  async watchCapture(chain, outcome) {
    if (outcome.live || this.stopping.has(chain.id) || this.chain(chain.id)?.state !== "recording") return;
    const reason = failureLineOf(await terminalOutput(chain.terminal)) || (outcome.exitCode === null ? "le terminal de l'enregistrement a disparu" : `ffmpeg s'est arrêté (code ${outcome.exitCode})`);
    if (!(await forgetTerminal(chain.terminal, outcome.unreadable ? null : outcome))) return;
    if (Date.now() - chain.startedAt < START_FAILURE_MS) {
      this.change((chains) => abandon(chains, chain.id));
      await deleteChainFiles(shellFiles, recordingsRoot(), chain.id).catch(() => {});
      notify(chainNotice("capture-failed", { ...chain, error: reason }));
      return;
    }
    this.change((chains) => recordingEnded(chains, chain.id, reason, Date.now()));
  }

  async watchTranscription(chain, outcome) {
    if (outcome.live || this.chain(chain.id)?.state !== "transcribing") return;
    const root = recordingsRoot();
    const transcript = outcome.exitCode === 0 ? await readTextFile(chainFile(root, chain.id, CHAIN_FILES.transcript)).catch(() => null) : null;
    if (transcript?.trim()) {
      await forgetTerminal(chain.terminal, outcome);
      try {
        await deleteAudio(shellFiles, root, chain.id);
      } catch (error) {
        this.change((chains) => transcriptionFailed(chains, chain.id, `audio non supprimé : ${messageOf(error)}`));
        return;
      }
      this.change((chains) => transcribed(chains, chain.id));
      this.pump();
      return;
    }
    // The exit code only: whisper's output could hold words heard in the meeting.
    const reason = outcome.exitCode === 0 ? "transcript vide"
      : outcome.exitCode === null ? "le terminal de la transcription a disparu"
      : `whisper-cli a échoué (code ${outcome.exitCode})`;
    if (!(await forgetTerminal(chain.terminal, outcome.unreadable ? null : outcome))) return;
    this.change((chains) => transcriptionFailed(chains, chain.id, reason));
    this.toast("transcription-failed", chain.id);
    this.pump();
  }

  /** The fiche from the transcript and Johan's consigne (benni/fiche.md), saved as draft.md. */
  async draft(chainId) {
    if (this.drafting.has(chainId)) return;
    this.drafting.add(chainId);
    const root = recordingsRoot();
    try {
      const chain = this.chain(chainId);
      const config = await this.config();
      const consigne = consigneOf(await readTextFile(benniFile("fiche.md")));
      const [program, args] = claudePrintCommand({
        prompt: fichePrompt({ consigne: consigne.text, meeting: chain.meeting, recordedMs: chain.recordedMs }),
        stdinFile: chainFile(root, chainId, CHAIN_FILES.transcript),
      });
      const fiche = ficheText(printedResult(await exec(program, args, { cwd: chainFolder(root, chainId), timeout: CLAUDE_TIMEOUT_MS })));
      if (this.chain(chainId)?.state !== "drafting") return;
      const draftPath = chainFile(root, chainId, CHAIN_FILES.draft);
      await writeTextFile(draftPath, `${fiche}\n`, await readTextFile(draftPath));
      if (this.change((chains) => drafted(chains, chainId))) this.toast("ready", chainId);
    } catch (error) {
      if (this.change((chains) => draftFailed(chains, chainId, messageOf(error)))) this.toast("draft-failed", chainId);
    } finally {
      this.drafting.delete(chainId);
      if (!this.chain(chainId)) await deleteChainFiles(shellFiles, root, chainId).catch(() => {});
    }
  }

  /**
   * The validated fiche (draft.md) into reunions/<meeting id> of the artefact: starts the write's
   * Claude session; watchWrite ends the write when the session answers.
   */
  async write(chainId) {
    if (this.writing.has(chainId)) return;
    this.writing.add(chainId);
    const root = recordingsRoot();
    try {
      const chain = this.chain(chainId);
      const config = await this.config();
      const resultPath = chainFile(root, chainId, CHAIN_FILES.writeResult);
      await shellFiles.remove(resultPath);
      const prompt = writePrompt({
        slug: config.artifact ?? COCKPIT_ARTIFACT, meeting: chain.meeting, now: new Date().toISOString(), key: writeKey(chain),
        draftPath: chainFile(root, chainId, CHAIN_FILES.draft), resultPath,
      });
      const sessionId = randomUuid();
      const started = await hc(writeSessionRunArgs({ prompt, folder: chainFolder(root, chainId), id: chainId, sessionId, tools: WRITE_TOOLS }));
      const address = runAddressOf(started.stdout);
      if (!this.change((chains) => writeStarted(chains, chainId, { terminal: address, sessionId }, Date.now()))) {
        if (await forgetTerminal(address, null)) await forgetWriteSession(sessionId);
      }
    } catch (error) {
      if (this.change((chains) => writeFailed(chains, chainId, messageOf(error)))) this.toast("write-failed", chainId);
    } finally {
      this.writing.delete(chainId);
    }
  }

  /** One look at the write's session: its answer (write-result.json) ends the write, so does its stop. */
  async watchWrite(chain, outcome) {
    if (this.writing.has(chain.id) || this.chain(chain.id)?.state !== "sending") return;
    const root = recordingsRoot();
    const resultText = await readTextFile(chainFile(root, chain.id, CHAIN_FILES.writeResult)).catch(() => null);
    const screen = outcome.status === "blocked" ? await terminalOutput(chain.terminal) : "";
    const verdict = writeSessionVerdict({ outcome, resultText, screen, key: writeKey(chain), startedAt: chain.writeStartedAt ?? Date.now(), now: Date.now() });
    if (verdict.kind === "awaiting") {
      this.showWriteApproval(chain);
      return;
    }
    if (verdict.kind === "pending") return;
    if (!(await forgetTerminal(chain.terminal, outcome.unreadable ? null : outcome))) return;
    await forgetWriteSession(chain.writeSessionId);
    if (verdict.kind === "failed") {
      if (this.change((chains) => writeFailed(chains, chain.id, verdict.reason))) this.toast("write-failed", chain.id);
      return;
    }
    let notesExisted;
    try {
      ({ notesExisted } = parseWriteResult(verdict.text));
    } catch (error) {
      if (this.change((chains) => writeFailed(chains, chain.id, messageOf(error), { refused: Boolean(error?.refused) }))) this.toast("write-failed", chain.id);
      return;
    }
    const ended = sent(this.chains, chain.id, { notesExisted });
    this.chains = ended.chains;
    this.publish();
    await deleteChainFiles(shellFiles, root, chain.id).catch((error) => console.log(`benni-cockpit: fichiers de l'enregistrement : ${messageOf(error)}`));
    notify(chainNotice("sent", ended.chain));
  }

  /**
   * Once per write session, even after a restart: the fiche window closes (awaitingApproval) and
   * the session's terminal opens in a peek over the tab, where Johan answers db_write's question.
   */
  showWriteApproval(chain) {
    if (this.approvalShown.has(chain.writeSessionId)) return;
    this.approvalShown.add(chain.writeSessionId);
    this.change((chains) => writeAwaitsApproval(chains, chain.id));
    try {
      run("terminal.peek", { terminal: chain.terminal });
    } catch (error) {
      console.log(`benni-cockpit: terminal de l'envoi : ${messageOf(error)}`);
    }
    this.toast("approve-write", chain.id);
  }

  toast(kind, chainId) {
    const chain = this.chain(chainId);
    if (!chain) return;
    const notice = chainNotice(kind, chain);
    if (notice.action?.name === "benni-cockpit.review") setShared(REVIEW_KEY, chainId);
    notify(notice);
  }
}
