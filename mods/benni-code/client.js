// The one way a view talks to the engine (engine/protocol.d.ts), over its private Unix socket through curl.
//
//   this.engine = new EngineClient(props(), view);
//   this.engine.follow(cx, () => ["shell"], () => { … });   one long poll; redraws after each answer
//   this.engine.shell / this.engine.thread(id)              what is known now, or null
//   await this.engine.rpc("thread.send", { id, text })      throws an Error with the engine's message
//   this.engine.act(cx, "thread.mark", { … })               the same from a click: a failure becomes a notification
//
// Every /rpc body goes through a file: a message or a secret in argv shows in `ps`.

import { appHome, checking, exec, hc, home, notify, settings, terminals, window as appWindow, writeTextFile } from "herdr";
import { randomUUID } from "crypto";
import { emptySyncState, foldSync, isEngineFree, keepTopics, reachOf, retryDelay, startPlan, syncRequest, threadTopic } from "./client-state.js";

const SYNC_SECONDS = 40;
const RPC_SECONDS = 180;
const HIDDEN_PAUSE_MS = 1000;
const EMPTY_ANSWER_PAUSE_MS = 500;
const START_CHECKS = 40;
const START_CHECK_MS = 250;
const ENGINE_LABEL = "benni.engine=1";

/** The engine could not be asked. `reach` says how (client-state.js reachOf). */
const REACH_WORDS = {
  silent: "Le moteur met du temps à répondre. J'attends.",
  absent: "Le moteur est arrêté. Il redémarre…",
  lost: "Le moteur s'est arrêté avant de répondre. Il redémarre…",
};
class EngineDown extends Error {
  constructor(reach) {
    super(REACH_WORDS[reach]);
    this.reach = reach;
  }
}

/** An action asked while the engine restarts waits this long for it. */
const REACH_TRIES = 20;

/**
 * Actions on their way to the engine, from every copy, by when they left: it is not replaced meanwhile. A copy closed
 * before its answer never takes its own out, so one older than any request can last no longer counts.
 */
const underWay = new Map();
const isAsked = () => [...underWay.values()].some((since) => Date.now() - since < (RPC_SECONDS + REACH_TRIES) * 1000);

/**
 * When a copy began to start the engine, null when none does: one start at a time for the whole window, since the
 * module is shared by its copies. A copy closed in the middle never clears it, so an old start is forgotten.
 */
const START_FORGOTTEN_MS = 30000;
let startingSince = null;

/** When a copy last looked whether the engine is older than its files, as after an update of this mod. */
const RENEW_EVERY_MS = 60000;
const QUIET_LOOK_MS = 300;
const QUIET_TRIES = 150;
let renewLookedAt = 0;

/** The list of threads as the last copy heard it, for a command run by a copy that does not follow it. */
let lastShell = null;
export const latestShell = () => lastShell;

/** After this long without a first answer, the screens say what they wait for. */
const SAID_AFTER_MS = 1500;

/**
 * Sends the body of file $1 with curl and deletes the file, whether the copy that asked is still there or not. An
 * engine that does not listen (7) received nothing: the file stays for the next try.
 */
const SEND_FILE = 'file=$1; shift; curl "$@" --data-binary "@$file"; code=$?; [ $code -eq 7 ] || rm -f "$file"; exit $code';
export const sendFileCommand = (file, curl) => ["/bin/sh", ["-c", SEND_FILE, "sh", file, ...curl]];
/** Requests a cut call left behind: none lasts an hour. */
const OPEN_OUTBOX = 'mkdir -p "$1" && chmod 700 "$1" && find "$1" -type f -name "*.json" -mmin +60 -delete';

async function reach(socket) {
  const probe = await exec("curl", ["-sS", "--max-time", "8", "--unix-socket", socket, "--data-binary", "{}", "http://engine/rpc/engine.about"]);
  return reachOf(probe.code);
}

/** Node in the PATH, else where its usual installers put it. */
const FIND_NODE = 'command -v node || for node in "$HOME"/.local/bin/node "$HOME"/.local/share/mise/shims/node "$HOME"/.volta/bin/node "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.local/share/fnm/aliases/default/bin/node /opt/homebrew/bin/node /usr/local/bin/node; do [ -x "$node" ] && { echo "$node"; break; }; done';

/**
 * Where exec's programs live: on Windows, Herdr runs them in its WSL distro, which spells the home and the app's
 * folder its own way, and the engine runs there too. { home, appHome }, asked once per window.
 */
const NO_WSL = "T3 Code tourne dans WSL : choisis une distribution pour « Cet ordinateur » dans Réglages › Machines de Herdr, puis redémarre Herdr.";
const GUEST_PATHS = 'printf "%s\\n" "$HOME" && wslpath -a -u "$1"';
let execPlace = null;
let execPlaceAsked = null;

async function askExecPlace() {
  if (appWindow()?.platform !== "windows") return { home: home(), appHome: appHome() };
  if (!settings()?.wsl) throw new Error(NO_WSL);
  const told = await exec("/bin/sh", ["-c", GUEST_PATHS, "sh", appHome()]);
  const [guestHome, guestAppHome] = told.stdout.trim().split("\n");
  if (told.code !== 0 || !guestHome?.startsWith("/") || !guestAppHome?.startsWith("/")) throw new Error(`WSL ne donne pas ses dossiers. ${told.stderr.trim()}`.trim());
  return { home: guestHome, appHome: guestAppHome };
}

export async function knownExecPlace() {
  execPlaceAsked ??= askExecPlace().then((place) => { execPlace = place; return place; }, (error) => { execPlaceAsked = null; throw error; });
  return execPlaceAsked;
}
/** The home and the app's folder as exec's programs spell them; Herdr's own until they are known. */
export const execHome = () => execPlace?.home ?? home();
export const execAppHome = () => execPlace?.appHome ?? appHome();

async function launchEngine(cleared, place) {
  const node = (await exec("/bin/sh", ["-c", FIND_NODE])).stdout.trim().split("\n")[0];
  if (!node) throw new Error("Node est introuvable : le moteur ne peut pas démarrer. Installe Node, l'app réessaie toute seule.");
  for (const address of cleared) await hc(["kill", address]);
  const run = await hc(["run", "--bg", "--json", "--keep", "--no-parent", "--no-notify", "--label", ENGINE_LABEL, "--cwd", place.home, "--", node, `${place.appHome}/mods/benni-code/engine/server.js`]);
  if (run.code !== 0) throw new Error(run.stderr.trim() || "Le moteur n'a pas démarré.");
  return JSON.parse(run.stdout).address;
}

/** What the engine printed before it gave up: an error at its start never reaches engine.log, only its terminal. */
const LAST_LINES = 8;
const STACK_FRAME = /^\s+at /;
async function lastWords(address) {
  const read = await hc(["read", address, "--lines", "200"]);
  return read.code === 0 ? read.stdout.trim().split("\n").filter((line) => line.trim() !== "" && !STACK_FRAME.test(line)).slice(-LAST_LINES).join("\n") : "";
}

const knownEngines = () => terminals().map((terminal) => ({ address: terminal.address, labels: terminal.labels, state: terminal.state, isShell: terminal.program?.shell === true, startedAt: terminal.created_ms ?? null }));

/** Starts an engine once the one before has ended: while it saves its state it no longer listens, and is still there. */
async function startEngine(cx, socket) {
  const place = await knownExecPlace();
  let launched = null;
  for (let check = 0; check < START_CHECKS; check++) {
    const reached = await reach(socket);
    if (reached === "ready" || reached === "silent") return;
    const plan = startPlan(knownEngines(), Date.now());
    if (plan.act === "start" && launched === null) launched = await launchEngine(plan.clear, place);
    await cx.sleep(START_CHECK_MS);
  }
  const words = launched === null ? "" : await lastWords(launched);
  throw new Error(words ? `Le moteur ne démarre pas. L'app réessaie. Il a écrit :\n${words}` : "Le moteur ne démarre pas. L'app réessaie ; son journal est dans ~/.local/state/benni-engine/engine.log.");
}

export class EngineClient {
  /**
   * `engine` (a layout prop) names another state folder, for trials: that engine is never started from here.
   * `owner` is the view this client works for: its poll ends with that view.
   */
  constructor({ engine = null } = {}, owner = undefined) {
    this.owner = owner;
    /** Both null until the engine's machine told its home (locate). */
    this.folder = engine;
    this.socket = engine === null ? null : `${engine}/engine.sock`;
    this.isTrial = engine !== null;
    this.state = emptySyncState();
    this.round = 0;
    /** The header that names the curl in flight, null when none is. */
    this.pollMark = null;
    /** null while all is well, else what the person should read. */
    this.problem = null;
    this.outbox = null;
    /** Whether the engine wrote the key it wants to be shown; an older one has none. */
    this.hasKey = false;
    /** The look under way, which every request made meanwhile waits for. */
    this.keyLook = null;
    /** When the first answer was asked for, null once it came. */
    this.waitingSince = null;
  }

  /** What a screen without any data yet waits for, in words; null while that is too short to say, or once it came. */
  waitingFor(now = Date.now()) {
    if (this.problem !== null) return this.problem;
    if (this.waitingSince === null || now - this.waitingSince < SAID_AFTER_MS) return null;
    return `J'attends la première réponse du moteur depuis ${Math.round((now - this.waitingSince) / 1000)} s. À son démarrage, il relit d'abord toutes les conversations de ce Mac.`;
  }

  get shell() { return this.state.topics.shell?.value ?? null; }
  thread(id) { return id ? this.state.topics[threadTopic(id)]?.value ?? null : null; }
  topic(name) { return this.state.topics[name]?.value ?? null; }
  /** Why the engine could not read that topic (a thread that is gone), or null. */
  topicProblem(name) { return this.state.topics[name]?.error ?? null; }

  /** Follows `topicsOf()` with one long poll. Call `refollow(cx)` when what it returns changes. */
  follow(cx, topicsOf, onChange = () => {}) {
    this.topicsOf = topicsOf;
    this.onChange = onChange;
    if (!checking()) this.refollow(cx);
  }

  /** Starts a poll on the topics wanted now, in place of the one in flight. */
  refollow(cx) {
    if (checking()) return;
    this.stop();
    const round = this.round;
    cx.spawn((cx) => this.poll(cx, round), { owner: this.owner });
  }

  /** Ends the poll, and its curl: the engine would hold it for 25 s more, and exec cannot be cancelled. */
  stop() {
    this.round += 1;
    if (this.pollMark !== null) exec("pkill", ["-f", this.pollMark]);
    this.pollMark = null;
  }

  async poll(cx, round) {
    let failures = 0;
    if (this.state.epoch === null) this.sayWaiting(cx, round);
    while (round === this.round) {
      const topics = this.topicsOf();
      this.state = keepTopics(this.state, topics);
      let moved = false;
      try {
        const response = await this.sync(syncRequest(this.state, topics));
        if (round !== this.round) return;
        this.state = foldSync(this.state, response);
        this.waitingSince = null;
        moved = Object.keys(response.topics).length > 0;
        if (response.topics.shell && this.shell) lastShell = this.shell;
        const wasDown = this.problem !== null;
        this.problem = null;
        failures = 0;
        if (moved || wasDown) this.tell(cx);
      } catch (error) {
        if (round !== this.round) return;
        failures += 1;
        this.problem = error.message;
        cx.notify();
        if (error.reach === "absent" && !this.isTrial) await this.revive(cx);
        await cx.sleep(retryDelay(failures));
        continue;
      }
      cx.notify();
      if (!this.isTrial) this.renewOldEngine(cx);
      if (!moved) await cx.sleep(EMPTY_ANSWER_PAUSE_MS);
      if (appWindow()?.visible === false) await cx.sleep(HIDDEN_PAUSE_MS);
    }
  }

  /** Draws again now and then until the first answer, so that the wait is told. */
  sayWaiting(cx, round) {
    this.waitingSince ??= Date.now();
    cx.timer.after(SAID_AFTER_MS + 50, (cx) => {
      if (round !== this.round || this.waitingSince === null) return;
      cx.notify();
      this.sayWaiting(cx, round);
    });
  }

  /** A view that fails on an answer says so, and the poll goes on. */
  tell(cx) {
    try {
      this.onChange(cx);
    } catch (error) {
      console.log("benni-code", error.stack ?? String(error));
      this.problem = `L'affichage a échoué : ${error.message}`;
    }
  }

  /** Starts the engine, unless another copy is at it: this one then just tries again later. */
  async revive(cx) {
    if (startingSince !== null && Date.now() - startingSince < START_FORGOTTEN_MS) return;
    startingSince = Date.now();
    try {
      await startEngine(cx, this.socket);
    } catch (error) {
      this.problem = error.message;
    }
    startingSince = null;
  }

  /**
   * An engine started before its files last changed speaks an older protocol than these views. It is asked to leave
   * once nothing is under way in it, asked again right before; the next failure of the poll starts the new one.
   * Its socket is as old as it is.
   */
  renewOldEngine(cx, now = Date.now()) {
    if (now - renewLookedAt < RENEW_EVERY_MS || !this.shell || !isEngineFree(this.shell)) return;
    renewLookedAt = now;
    cx.spawn(async (cx) => {
      const newer = await exec("find", [`${execAppHome()}/mods/benni-code/engine`, "-name", "*.js", "-newer", this.socket]);
      if (newer.code !== 0 || newer.stdout.trim() === "") return;
      // A window that opens asks a lot at once: the first quiet moment is waited for.
      for (let tries = 0; tries < QUIET_TRIES; tries += 1) {
        if (!isAsked()) {
          const latest = await this.ask("sync", ["--data-binary", JSON.stringify({ epoch: null, topics: { shell: 0 } })], SYNC_SECONDS);
          if (!isEngineFree(latest.topics.shell.value)) return;
          if (!isAsked()) return void await this.rpc("engine.stop");
        }
        await cx.sleep(QUIET_LOOK_MS);
      }
    });
  }

  /** One request; its JSON answer. Throws EngineDown when nothing answers. `file` holds the body, and goes with the request. */
  async ask(path, args, seconds, file = null) {
    await this.locate();
    const curl = ["-sS", "--max-time", String(seconds), "--unix-socket", this.socket, ...await this.keyHeader(), ...args, `http://engine/${path}`];
    const options = { timeout: (seconds + 5) * 1000 };
    const { code, stdout, stderr } = await (file === null ? exec("curl", curl, options) : exec(...sendFileCommand(file, curl), options));
    if (code !== 0) {
      // Another engine may have come, with or without a key.
      this.hasKey = false;
      throw new EngineDown(reachOf(code));
    }
    try {
      return JSON.parse(stdout);
    } catch {
      throw new Error(`Réponse illisible du moteur. ${stderr.trim()}`.trim());
    }
  }

  /** The engine's key, read by curl from its file at each request: `ps` never shows it, and a new key is the one sent. */
  async keyHeader() {
    const file = `${this.folder}/engine-key`;
    if (!this.hasKey) {
      this.keyLook ??= exec("/bin/test", ["-r", file]).then(({ code }) => { this.keyLook = null; return code === 0; });
      this.hasKey = await this.keyLook;
    }
    return this.hasKey ? ["-H", `@${file}`] : [];
  }

  async sync(request) {
    const mark = `x-benni-poll: ${randomUUID()}`;
    this.pollMark = mark;
    try {
      const value = await this.ask("sync", ["-H", mark, "--data-binary", JSON.stringify(request)], SYNC_SECONDS);
      if (value.ok === false) throw new Error(value.error);
      return value;
    } finally {
      if (this.pollMark === mark) this.pollMark = null;
    }
  }

  async rpc(method, params = {}) {
    this.outbox ??= this.openOutbox().catch((error) => { this.outbox = null; throw error; });
    const file = `${await this.outbox}/${randomUUID()}.json`;
    await writeTextFile(file, JSON.stringify(params), null);
    underWay.set(file, Date.now());
    let value;
    try {
      value = await this.askOnceThere(`rpc/${method}`, file);
    } catch (error) {
      // Nobody took it, or the request itself was cut: the file is still there.
      if (error.reach === "absent" || !(error instanceof EngineDown)) exec("rm", ["-f", file]);
      throw error;
    } finally {
      underWay.delete(file);
    }
    if (!value.ok) throw new Error(value.error);
    return value.result;
  }

  /** Nothing listens: nothing was received, so the request can be made again once the engine is back. */
  async askOnceThere(path, file) {
    for (let left = REACH_TRIES; ; left--) {
      try {
        return await this.ask(path, [], RPC_SECONDS, file);
      } catch (error) {
        if (error.reach !== "absent" || left === 0) throw error;
        await exec("sleep", ["0.5"]);
      }
    }
  }

  /** From a click: runs the method, then `then(result, cx)`; a failure shows as a notification. */
  act(cx, method, params, then = null) {
    cx.spawn(async (cx) => {
      try {
        const result = await this.rpc(method, params);
        then?.(result, cx);
      } catch (error) {
        notify({ title: "L'action n'a pas abouti", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  async locate() {
    if (this.socket !== null) return;
    this.folder = `${(await knownExecPlace()).home}/.local/state/benni-engine`;
    this.socket = `${this.folder}/engine.sock`;
  }

  /** The folder is private to the person (0700), so are the files a mod can only write as 0644. */
  async openOutbox() {
    await this.locate();
    const outbox = `${this.folder}/outbox`;
    await exec("/bin/sh", ["-c", OPEN_OUTBOX, "sh", outbox]);
    return outbox;
  }
}
