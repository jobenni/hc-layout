// The message being written: text, attachments, @files, #pull requests and /commands, the model and its limits, and
// the button that sends, queues or stops. The panels that wait for an answer sit above it (composer-requests.js).

import { PathBuilder, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Textarea, TextareaState } from "gpui-base";
import { exec, notify, pickFiles, readTextFile, writeTextFile } from "herdr";
import { noteArea } from "../client-areas.js";
import { setModelMenuOpen, setTyping } from "../client-commands.js";
import { button, chip, iconButton, kbd, notice } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { ago, baseName, modelName, plural, tokenCount } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { loadPicture } from "../ui/pictures.js";
import { BODY_LINE, RADIUS, TEXT, monoFont } from "../ui/tokens.js";
import { draftOf, emptyStash, isEmpty, keepDraft, loadFromDisk, newDraftKey, putAside, stashed, takeBack } from "./composer-drafts.js";
import { ModelMenu } from "./composer-models.js";
import { EFFORT_LABELS, RUNTIME_MODES, addAttachments, attachmentKind, bigPaste, continuedLine, effortBeside, footerRoom, insertedPart, keysWarning, matchingCommands, matchingSkills, mentionsIn, pullsIn, recallStep, replaceTrigger, sendAction, skillBody, skillFiles, skillMention, threadCitation, threadsIn, triggerAt, withAddition, withoutKeys, withoutSkills, withoutSubmitBreak } from "./composer-model.js";
import { usageTone } from "./details-model.js";
import { openPicture } from "./chat-picture.js";
import { openFileInPanel } from "./files-request.js";
import { chatWidth, preference } from "./settings-preferences.js";

const ROWS_MIN = 2;
const ROWS_MAX = 9;
const THREADS_CITED = 5;
const COMPOSER_CONTEXT = "BenniComposer";
const MENU_CONTEXT = "BenniComposerMenu";
/** Nothing is written, or a message sent before is shown again: the arrows walk through those. */
const RECALL_CONTEXT = "BenniComposerRecall";
const EMPTY_CONTEXT = "BenniComposerEmpty";
/** Nothing is written and Claude suggests the next message. */
const SUGGESTION_CONTEXT = "BenniComposerSuggestion";
/** A question waits and nothing is written: digits pick its options. */
const OPTIONS_CONTEXT = "BenniComposerOptions";
/**
 * Claude refuses HEIC and reduces what is larger by itself: $2 as a file of folder $1 it can take, $4 px at most,
 * whose path is printed; nothing when the picture is fine as it is.
 */
const LIGHTER_PICTURE = `mkdir -p "$1" && chmod 700 "$1"
side=$(sips -g pixelWidth -g pixelHeight "$2" 2>/dev/null | awk '/pixel/ { if ($2 > most) most = $2 } END { print most + 0 }')
format=; case "$(printf %s "$2" | tr A-Z a-z)" in *.heic|*.heif|*.tif|*.tiff|*.bmp) format=jpeg ;; *.jpg|*.jpeg) [ "$side" -gt "$4" ] && format=jpeg ;; *.png) [ "$side" -gt "$4" ] && format=png ;; esac
[ -n "$format" ] && [ "$side" -gt 0 ] || exit 0
[ "$side" -gt "$4" ] && resize="-Z $4" || resize=
sips -s format $format $resize "$2" --out "$3.$format" >/dev/null 2>&1 && chmod 600 "$3.$format" && printf %s "$3.$format"`;
const LARGEST_SIDE = 2576;
const SMALL_SIDE = 2000;
const OPTION_KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const SAVE_CLIPBOARD_IMAGE = 'mkdir -p "$1" && chmod 700 "$1" && osascript -e "set out to open for access POSIX file \\"$2\\" with write permission" -e "write (the clipboard as «class PNGf») to out" -e "close access out"';

let keysAreBound = false;

/** Later bindings win over earlier ones, and all of them over the text area's own keys. */
function bindKeys(cx) {
  if (keysAreBound) return;
  keysAreBound = true;
  const within = (context, bindings) => Object.entries(bindings).map(([keystroke, action]) => ({ keystroke, action: `benni_composer_${action}`, context: `${context} > Input` }));
  cx.bind_keys([
    ...within(COMPOSER_CONTEXT, { enter: "send", "cmd-enter": "send_other", "cmd-alt-enter": "send_new", "ctrl-enter": "queue_first", "alt-up": "queue_edit", escape: "escape", "cmd-shift-v": "paste_plain" }),
    ...within(EMPTY_CONTEXT, { "cmd-z": "undo" }),
    ...within(SUGGESTION_CONTEXT, { tab: "accept", right: "accept" }),
    ...within(RECALL_CONTEXT, { up: "older", down: "newer" }),
    ...within(OPTIONS_CONTEXT, Object.fromEntries(OPTION_KEYS.map((digit) => [String(digit), `option_${digit}`]))),
    ...within(MENU_CONTEXT, { up: "up", down: "down", tab: "send", escape: "escape" }),
  ]);
}

/**
 * `host` gives what surrounds the text:
 *   draftKey()    names the draft kept for this place
 *   folder()      where @files are looked for
 *   project()     the project's id, for #pull requests
 *   configDir()   the config folder of the login that runs here, where its skills are
 *   commands()    the /commands of the session
 *   ownCommands() those this app runs itself: { name, description, run(cx) }
 *   models()      the models of the login that runs here
 *   choices()     { model, effort, fast, runtimeMode, interactionMode, compared? } shown now
 *   choose(change, cx)
 *   compare(model, cx)   in a new thread, adds a model to those that get the message, or takes it out
 *   openCited({ kind, id, url }, cx)   opens the thread or the pull request a chip names
 *   send({ text, attachments, steer, then }, cx)   then: null, "next" (thread that waits) or "new"
 *   stop(cx), undo(cx), steerFirst(cx), editLast(cx), pickOption(number, cx)
 *   sent()        the messages already sent here, oldest first
 *   status()      { running, elsewhere, context, isNew, hasQuestion, limit, suggestion }
 *   width()       the room it has: labels give way to icons when it is short
 */
export class Composer {
  constructor(engine, host) {
    this.engine = engine;
    this.host = host;
    this.attachments = [];
    this.pictures = new Map();
    this.menu = null;
    this.modelMenu = new ModelMenu((change, cx) => this.host.choose(change, cx), (model, cx) => this.host.compare(model, cx));
    /** What was taken out of the last paste: the names of the keys, or null. */
    this.keysRemoved = null;
    /** The suggestion Escape put away. */
    this.refused = null;
    this.trigger = null;
    this.suggestions = [];
    this.highlighted = 0;
    this.recalled = null;
    this.previous = "";
    this.current = "";
    this.previousCursor = 0;
    this.cursor = 0;
  }

  init(cx) {
    bindKeys(cx);
    loadFromDisk();
    this.menuScroll = ScrollHandle.new();
    this.field = TextareaState.new({ placeholder: "Demande quelque chose, @ pour un fichier, / pour une commande, $ pour un skill", rows: ROWS_MIN });
    this.field.set_auto_grow(ROWS_MIN, ROWS_MAX);
    this.field.on("change", (_event, cx) => this.changed(cx));
    this.field.on("submit", (event, cx) => {
      if (event?.shift || (entersLine() && !this.isSuggesting)) return this.continueLine(cx);
      const text = withoutSubmitBreak(this.previous, this.field.value());
      if (text !== this.field.value()) {
        this.write(text, this.previousCursor);
        this.trigger = triggerAt(text, this.previousCursor);
      }
      this.confirm(cx);
    });
    this.field.on("paste_other", (_event, cx) => this.pasteImage(cx));
    this.field.on("focus", () => { setTyping(true); noteArea("composer"); });
    this.field.on("blur", () => setTyping(false));
    this.loadDraft(cx);
  }

  // ── The draft ───────────────────────────────────────────────────────────────────────────────

  loadDraft(cx) {
    this.draftKey = this.host.draftKey();
    this.put(draftOf(this.draftKey), cx);
    this.closeMenus();
  }

  /** Another place, or a draft thrown away elsewhere: shows what is kept for where we are now. */
  followDraft(cx) {
    const key = this.host.draftKey();
    if (this.draftKey !== key) {
      // Typed before the first project was known: the message goes along.
      const early = this.draftKey === newDraftKey(null) ? this.takeMessage() : null;
      this.loadDraft(cx);
      if (early && !isEmpty(early)) this.replaceWith(early, cx);
      return;
    }
    if (this.hasContent() && isEmpty(draftOf(this.draftKey))) this.put({ text: "", attachments: [] }, cx);
  }

  message() {
    return { text: this.current, attachments: this.attachments };
  }

  /** Empties the composer and gives what was in it. */
  takeMessage() {
    const message = this.message();
    this.attachments = [];
    this.write("");
    this.keep();
    return message;
  }

  put({ text, attachments }, cx) {
    this.attachments = attachments;
    this.write(text);
    this.readPictures(cx);
  }

  /** Puts a message there in place of the one being written, which goes to the pile. */
  replaceWith(message, cx) {
    if (this.hasContent() && this.current !== message.text) putAside(this.message());
    this.put(message, cx);
    this.keep();
    this.focus();
    cx.notify();
  }

  add({ text, attachments }, cx) {
    this.write(withAddition(this.current, text));
    this.attach(attachments, cx);
    this.focus();
  }

  keep() {
    keepDraft(this.draftKey, this.message());
  }

  /** `isPlain`: as it is, its citations left as words. */
  write(text, cursor = text.length, { isPlain = false } = {}) {
    this.field.set_value(text);
    for (const { kind, label, start, end } of isPlain ? [] : citations(text)) {
      this.field.replace_range_with_token({ start, end }, { id: `${kind}:${start}`, text: text.slice(start, end), label });
    }
    this.field.set_selected_range({ start: cursor, end: cursor });
    this.previous = text;
    this.current = text;
    this.previousCursor = cursor;
    this.cursor = cursor;
    this.recalled = null;
  }

  focus() {
    this.field.focus();
  }

  changed(cx) {
    const typed = this.field.value();
    if (typed === this.current) return;
    const added = insertedPart(this.current, typed);
    const { text: clean, found } = withoutKeys(typed.slice(added.start, added.end));
    const value = typed.slice(0, added.start) + clean + typed.slice(added.end);
    const cursor = found.length > 0 ? added.start + clean.length : this.field.selected_range().start;
    if (found.length > 0) this.keysRemoved = found;
    const pasted = bigPaste(this.current, value, cursor);
    if (pasted) return this.attachPasted(pasted, cx);
    if (found.length > 0) {
      this.write(value, cursor);
      this.keep();
      return cx.notify();
    }
    const [wasEmpty, hadContent, wasRecalled] = [this.current === "", this.hasContent(), this.recalled !== null];
    this.previous = this.current;
    this.previousCursor = this.cursor;
    this.current = value;
    this.cursor = cursor;
    this.recalled = null;
    this.keep();
    const before = this.trigger;
    this.trigger = triggerAt(value, this.cursor);
    if (this.trigger) this.suggest(cx);
    if (before || this.trigger || wasRecalled || wasEmpty !== (value === "") || hadContent !== this.hasContent()) cx.notify();
  }

  /** What Claude thinks the person will say next, while nothing is written. */
  get suggestion() {
    const { suggestion = null } = this.host.status();
    return this.current === "" && this.attachments.length === 0 && suggestion !== this.refused ? suggestion : null;
  }

  acceptSuggestion(cx) {
    if (this.suggestion === null) return;
    this.write(this.suggestion);
    this.keep();
    this.focus();
    cx.notify();
  }

  openCitation(text, cx) {
    const [file, thread, pull] = [mentionsIn(text)[0], threadsIn(text)[0], pullsIn(text)[0]];
    if (thread) this.host.openCited({ kind: "thread", id: thread.id }, cx);
    else if (pull) this.host.openCited({ kind: "pull", url: pull.url }, cx);
    else if (file) openFileInPanel({ path: file.path });
  }

  get isSuggesting() { return this.trigger !== null && this.suggestions.length > 0; }

  /** Enter: sends, or goes to the line when that is what the person chose. A menu's choice comes first. */
  enter(cx) {
    if (!entersLine() || this.isSuggesting) return this.confirm(cx);
    const { start, end } = this.field.selected_range();
    const [from, to] = [Math.min(start, end), Math.max(start, end)];
    this.write(`${this.current.slice(0, from)}\n${this.current.slice(to)}`, from + 1);
    this.keep();
    this.continueLine(cx);
    cx.notify();
  }

  /** Shift+Enter, its line break already there: a list, a quote or a fence goes on. */
  continueLine(cx) {
    const next = continuedLine(this.current, this.field.selected_range().start);
    if (!next) return;
    this.write(next.text, next.cursor);
    this.keep();
    cx.notify();
  }

  /** The clipboard as it is: no key looked for, no file made of a long text. */
  pastePlain(cx) {
    const text = cx.read_from_clipboard();
    if (!text) return this.pasteImage(cx);
    const { start, end } = this.field.selected_range();
    const [from, to] = [Math.min(start, end), Math.max(start, end)];
    this.write(this.current.slice(0, from) + text + this.current.slice(to), from + text.length, { isPlain: true });
    this.trigger = null;
    this.keep();
    cx.notify();
  }

  hasContent() {
    return this.current.trim() !== "" || this.attachments.length > 0;
  }

  // ── Put aside, and sent before ──────────────────────────────────────────────────────────────

  /** Cmd+S: puts the message aside, or shows those put aside when nothing is written. */
  stash(cx) {
    if (this.hasContent()) putAside(this.takeMessage());
    else if (stashed().length > 0) this.showMenu("stash");
    cx.notify();
  }

  unstash(message, cx) {
    takeBack(message);
    this.replaceWith({ text: message.text, attachments: message.attachments }, cx);
  }

  recall(direction, cx) {
    const sent = this.host.sent();
    const at = recallStep(sent, this.recalled, direction);
    if (at === this.recalled) return;
    this.write(at === null ? "" : sent[at]);
    this.recalled = at;
    this.keep();
    cx.notify();
  }

  // ── The menus ───────────────────────────────────────────────────────────────────────────────

  suggest(cx) {
    this.highlighted = 0;
    const { kind, query } = this.trigger;
    if (kind === "command") {
      const own = this.host.ownCommands().map((command) => ({ ...command, argumentHint: "" }));
      const names = new Set(own.map(({ name }) => name));
      const theirs = preference("skillsInSlash") ? this.host.commands() : withoutSkills(this.host.commands());
      this.suggestions = matchingCommands([...own, ...theirs.filter(({ name }) => !names.has(name))], query)
        .map((command) => ({ text: `/${command.name}`, label: `/${command.name}`, detail: [command.argumentHint, command.description].filter(Boolean).join("  "), icon: command.run ? "app-window" : "square-terminal", run: command.run }));
      return;
    }
    if (kind === "skill" || kind === "skillText") {
      const { start } = this.trigger;
      this.suggestions = matchingSkills(this.host.commands(), query).map(({ name, description }) => ({ text: skillMention(name, start), label: name, detail: description, icon: "sparkles", ...(kind === "skillText" ? { read: () => this.skillText(name) } : {}) }));
      return;
    }
    const read = kind === "file" ? () => this.filesAndThreads(query) : () => this.pullRequests(query);
    cx.spawn(async (cx) => {
      const found = await read().catch(() => []);
      if (this.trigger?.kind !== kind || this.trigger.query !== query) return;
      this.suggestions = found;
      cx.notify();
    });
  }

  async filesAndThreads(query) {
    const { entries } = await this.engine.rpc("files.complete", { folder: this.host.folder(), query, limit: 30 });
    const wanted = query.toLowerCase();
    const { shell } = this.engine;
    const named = (list, nameOf) => (wanted.length < 2 ? [] : (list ?? []).filter((one) => nameOf(one).toLowerCase().includes(wanted)).slice(0, THREADS_CITED));
    const loginOf = (thread) => shell.projects.find(({ id }) => id === thread.project)?.configDir ?? null;
    return [
      ...entries.map((entry) => ({ text: `@${entry.path}`, label: baseName(entry.path), detail: entry.path, icon: entry.kind === "directory" ? "folder" : "file" })),
      ...named(shell?.threads, ({ title }) => title).map((thread) => ({ text: threadCitation(thread, loginOf(thread)), label: thread.title, detail: "Thread : Claude pourra lire sa transcription", icon: "message-square" })),
      ...named(shell?.projects.filter(({ hidden }) => !hidden), ({ name }) => name).map((project) => ({ text: `le projet « ${project.name} » (${project.folder})`, label: project.name, detail: `Projet : ${project.folder}`, icon: "folder-git-2" })),
      ...named(this.host.models(), ({ name }) => name).map((model) => ({ text: `le modèle ${model.name} (${model.id})`, label: model.name, detail: "Modèle", icon: "cpu" })),
    ];
  }

  /** The words of a skill, from its own file or the plugin that brings it. */
  async skillText(name) {
    const configDir = this.host.configDir();
    const [plugin, own] = name.split(":");
    const installed = own ? Object.entries(JSON.parse(await readTextFile(`${configDir}/plugins/installed_plugins.json`) || "{}").plugins ?? {}).filter(([id]) => id.startsWith(`${plugin}@`)).flatMap(([, places]) => places.map(({ installPath }) => `${installPath}/skills/${own}/SKILL.md`)) : [];
    for (const path of [...installed, ...skillFiles(name, { folder: this.host.folder(), configDir })]) {
      const text = await readTextFile(path).catch(() => null);
      if (text) return skillBody(text);
    }
    throw new Error(`Le texte de « ${name} » est introuvable : utilise-le avec $.`);
  }

  async pullRequests(query) {
    const { pullRequests } = await this.engine.rpc("forge.pulls", { projects: [this.host.project()], state: "all", text: /^\d*$/.test(query) ? "" : query, limit: 30 });
    return pullRequests.filter((pull) => !/^\d+$/.test(query) || String(pull.number).startsWith(query))
      .map((pull) => ({ text: `#${pull.number} (${pull.url})`, label: `#${pull.number} ${pull.title}`, detail: pull.headBranch, icon: pull.state === "merged" ? "git-merge" : "git-pull-request" }));
  }

  pick(suggestion, cx) {
    if (suggestion.read) return this.pickRead(suggestion, cx);
    const { text, cursor } = replaceTrigger(this.current, this.trigger, suggestion.run ? "" : suggestion.text);
    this.trigger = null;
    this.write(suggestion.run ? text.trimStart() : text, suggestion.run ? 0 : cursor);
    this.keep();
    this.focus();
    suggestion.run?.(cx);
    cx.notify();
  }

  /** A suggestion whose words are in a file. */
  pickRead({ read }, cx) {
    const { trigger, current } = this;
    this.trigger = null;
    cx.spawn(async (cx) => {
      try {
        const words = await read();
        if (this.current !== current) return;
        const { text, cursor } = replaceTrigger(current, trigger, words);
        this.write(text, cursor);
        this.keep();
        this.focus();
      } catch (error) {
        notify({ title: "Rien n'a été inséré", body: error.message, level: "warning" });
      }
      cx.notify();
    });
  }

  /** Enter: takes the highlighted suggestion while a menu is open, else sends. */
  confirm(cx) {
    if (this.isSuggesting) return this.pick(this.suggestions[this.highlighted], cx);
    this.submit(cx, { steer: this.steersFirst });
  }

  move(by, cx) {
    const count = this.suggestions.length;
    if (count > 0) this.highlighted = (this.highlighted + by + count) % count;
    this.menuScroll.scroll_to_item(this.highlighted);
    cx.notify();
  }

  closeMenus() {
    this.trigger = null;
    this.showMenu(null);
  }

  showMenu(id) {
    this.menu = id;
    setModelMenuOpen(id === "model");
  }

  openMenu(id, cx) {
    this.showMenu(this.menu === id ? null : id);
    if (this.menu === "model") this.modelMenu.open(cx);
    cx.notify();
  }

  /** Cmd+1 to Cmd+9 while the model menu is open. */
  pickModel(place, cx) {
    if (this.menu !== "model") return;
    this.modelMenu.pickNumber(place, cx);
    this.showMenu(null);
    cx.notify();
  }

  /** Closes what is open; with nothing open nor written, stops Claude. */
  escape(cx) {
    if (this.trigger || this.menu) this.closeMenus();
    else if (this.suggestion !== null) this.refused = this.suggestion;
    else if (this.current === "" && this.host.status().running) this.host.stop(cx);
    cx.notify();
  }

  stepEffort(direction, cx) {
    const { model, effort } = this.host.choices();
    const models = this.host.models();
    const next = effortBeside(effort, (models.find((one) => one.id === model) ?? models[0])?.efforts ?? [], direction);
    if (next) this.host.choose({ effort: next }, cx);
  }

  // ── Sending ─────────────────────────────────────────────────────────────────────────────────

  /** Whether what is written during a turn joins it, or waits for its end: the other choice is Cmd+Enter's. */
  get steersFirst() { return this.host.status().running && preference("whenBusy") === "steer"; }

  /** `steer`: into the turn under way instead of after it. `then`: where to go once sent. */
  submit(cx, { steer = false, then = null } = {}) {
    if (this.host.status().elsewhere || !this.hasContent()) return;
    const message = this.takeMessage();
    this.closeMenus();
    this.host.send({ text: message.text.trim(), attachments: message.attachments, steer, then }, cx);
    cx.notify();
  }

  /** Cmd+Enter: the other way during a turn; else sends and goes to the next thread that waits. Where Enter goes to the line, it sends. */
  submitOther(cx) {
    if (entersLine()) return this.confirm(cx);
    this.submit(cx, this.host.status().running ? { steer: !this.steersFirst } : { then: "next" });
  }

  /** Puts back a message that could not be sent, in the place it was written for. */
  restore({ text, attachments }, key, cx) {
    if (key !== this.draftKey) return keepDraft(key, { text, attachments });
    if (this.hasContent()) return putAside({ text, attachments });
    this.put({ text, attachments }, cx);
    this.keep();
  }

  // ── Attachments ─────────────────────────────────────────────────────────────────────────────

  attach(paths, cx) {
    this.attachments = addAttachments(this.attachments, paths);
    this.keep();
    this.readPictures(cx);
    for (const path of paths) if (attachmentKind(path) === "image") this.lighten(path, cx);
    cx.notify();
  }

  /** Puts a copy Claude can take in place of a picture it could not, or too large. */
  lighten(path, cx) {
    cx.spawn(async (cx) => {
      const folder = `${this.engine.folder}/pasted`;
      const { stdout } = await exec("/bin/sh", ["-c", LIGHTER_PICTURE, "sh", folder, path, `${folder}/image-${Date.now()}`, String(preference("shrinkImages") ? SMALL_SIDE : LARGEST_SIDE)]);
      const lighter = stdout.trim();
      if (!lighter || !this.attachments.includes(path)) return;
      this.attachments = this.attachments.map((one) => (one === path ? lighter : one));
      this.keep();
      this.readPictures(cx);
      cx.notify();
    });
  }

  detach(path, cx) {
    this.attachments = this.attachments.filter((one) => one !== path);
    this.keep();
    cx.notify();
  }

  readPictures(cx) {
    for (const path of this.attachments) {
      if (attachmentKind(path) !== "image" || this.pictures.has(path)) continue;
      this.pictures.set(path, null);
      cx.spawn(async (cx) => { this.pictures.set(path, await loadPicture(path)); cx.notify(); });
    }
  }

  pickAttachments(cx) {
    cx.spawn(async (cx) => {
      const paths = await pickFiles({ prompt: "Joindre", multiple: true });
      if (paths) this.attach(paths, cx);
    });
  }

  pasteImage(cx) {
    cx.spawn(async (cx) => {
      const folder = `${this.engine.folder}/pasted`;
      const path = `${folder}/image-${Date.now()}.png`;
      const saved = await exec("/bin/sh", ["-c", SAVE_CLIPBOARD_IMAGE, "sh", folder, path]);
      if (saved.code === 0) this.attach([path], cx);
    });
  }

  /** A paste too long for a message becomes a file beside it. */
  attachPasted({ pasted, text, cursor }, cx) {
    this.write(text, cursor);
    cx.spawn(async (cx) => {
      const folder = `${this.engine.folder}/pasted`;
      const path = `${folder}/texte-${Date.now()}.txt`;
      await exec("/bin/sh", ["-c", 'mkdir -p "$1" && chmod 700 "$1"', "sh", folder]);
      await writeTextFile(path, pasted, null);
      this.attach([path], cx);
    });
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────

  keyContexts(isMenuOpen) {
    const isBlank = this.current === "";
    return [COMPOSER_CONTEXT, isBlank && EMPTY_CONTEXT, this.suggestion !== null && SUGGESTION_CONTEXT, (isBlank || this.recalled !== null) && RECALL_CONTEXT, isBlank && this.host.status().hasQuestion && OPTIONS_CONTEXT, isMenuOpen && MENU_CONTEXT].filter(Boolean).join(" ");
  }

  /** The rounded card with everything in it. */
  render(t) {
    const { running, elsewhere } = this.host.status();
    const open = this.trigger !== null && this.suggestions.length > 0;
    const actions = {
      send: (cx) => this.enter(cx), send_other: (cx) => this.submitOther(cx), send_new: (cx) => this.submit(cx, { then: "new" }),
      queue_first: (cx) => this.host.steerFirst(cx), queue_edit: (cx) => this.host.editLast(cx), undo: (cx) => this.host.undo(cx), accept: (cx) => this.acceptSuggestion(cx), paste_plain: (cx) => this.pastePlain(cx),
      older: (cx) => this.recall(-1, cx), newer: (cx) => this.recall(1, cx), up: (cx) => this.move(-1, cx), down: (cx) => this.move(1, cx), escape: (cx) => this.escape(cx),
      ...Object.fromEntries(OPTION_KEYS.map((digit) => [`option_${digit}`, (cx) => this.host.pickOption(digit, cx)])),
    };
    const card = Object.entries(actions).reduce((el, [name, act]) => el.on_action(`benni_composer_${name}`, (_event, cx) => act(cx)),
      v_flex().id("composer").w_full().rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.card).shadow_sm().key_context(this.keyContexts(open)))
      .on_drop((event, cx) => this.attach(event.paths, cx))
      .when(this.attachments.length > 0, (el) => el.child(this.attachmentStrip(t)))
      .when(this.suggestion !== null, (el) => el.child(h_flex().id("suggestion").mx(8).mt(8).px(8).min_h(28).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.row).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_event, cx) => this.acceptSuggestion(cx))
        .child(icon("sparkles", 14)).child(div().flex_1().min_w(0).truncate().child(this.suggestion ?? "")).child(kbd("Tab", t))))
      .child(div().id("composer-text").px(16).pt(14).pb(6).text_size(TEXT.body).line_height(BODY_LINE).when(preference("composerFont") === "code", (el) => el.font_family(monoFont())).text_color(t.foreground).cursor_text()
        .on_click(() => this.focus()).child(Textarea.new(this.field).token((token) => mentionChip(token, t)).on_token_click(({ token }, cx) => this.openCitation(token.text, cx))))
      .child(this.footer(t, { running, elsewhere }));
    const suggestions = open ? menuSurface("composer-suggestions", t,
      this.suggestions.map((one, index) => ({ label: one.label, detail: one.detail, icon: one.icon, highlighted: index === this.highlighted, run: (cx) => this.pick(one, cx) })),
      () => {}, { width: 460, tallest: 300, handle: this.menuScroll }) : null;
    return v_flex().w_full().max_w(chatWidth()).gap(8).when(this.keysRemoved !== null, (el) => el.child(this.keysNotice(t))).child(popover("composer-anchor", card, suggestions, (_cx) => { this.trigger = null; }, { corner: "bottom_left" }));
  }

  keysNotice(t) {
    return notice("keys-removed", keysWarning(this.keysRemoved), "warning", t, { action: button("keys-understood", "Compris", "outline", t, (cx) => { this.keysRemoved = null; cx.notify(); }, { height: 24 }) });
  }

  attachmentStrip(t) {
    return h_flex().px(12).pt(12).gap(6).flex_wrap().items_center().children(this.attachments.map((path, index) => {
      const remove = (cx) => this.detach(path, cx);
      const picture = this.pictures.get(path);
      if (!picture) return chip(`attached-${index}`, baseName(path), t, { icon: attachmentKind(path) === "image" ? "image" : "file", onRemove: remove });
      return div().id(`attached-${index}`).relative().size(56).flex_none().rounded(RADIUS.lg).overflow_hidden().border_1().border_color(t.border).cursor_pointer().tooltip(baseName(path))
        .on_click(() => openPicture(path)).child(image(picture).size_full())
        .child(div().absolute().top(2).right(2).rounded(RADIUS.md).bg(withAlpha(t.background, 0.7)).child(iconButton(`attached-${index}-remove`, "x", "Retirer", t, remove, { size: 18, glyph: 11 })));
    }));
  }

  footer(t, { running, elsewhere }) {
    const { model, effort, fast, runtimeMode, interactionMode, compared = [] } = this.host.choices();
    const { context, limit, isNew } = this.host.status();
    const models = this.host.models();
    const mode = RUNTIME_MODES.find((one) => one.id === runtimeMode) ?? RUNTIME_MODES[0];
    const planning = interactionMode === "plan";
    const { roomy, showsFigures } = footerRoom({ width: this.host.width(), hasStash: stashed().length > 0, hasLimit: limit !== null, hasContext: context !== null });
    return h_flex().px(8).pb(8).gap(4).items_center()
      .child(iconButton("attach", "plus", "Joindre des fichiers", t, (cx) => this.pickAttachments(cx)))
      .child(iconButton("plan-mode", "list-checks", planning ? "Mode plan : Claude propose avant d'agir" : "Passer en mode plan", t, (cx) => this.host.choose({ interactionMode: planning ? "build" : "plan" }, cx), { on: planning, color: planning ? t.question : null }))
      .when(stashed().length > 0, (el) => el.child(this.picker("stash", t, h_flex().gap(5).items_center().child(icon("inbox", 14)).child(String(stashed().length)), "Messages mis de côté", this.stashItems(), 320, "bottom_left")))
      .child(div().flex_1())
      .when(limit !== null, (el) => el.child(limitLabel(limit, t, showsFigures)))
      .when(context !== null, (el) => el.child(contextMeter(context, t, showsFigures)))
      .child(this.picker("access", t, h_flex().gap(5).items_center().child(icon(mode.icon, 14)).when(roomy, (el) => el.child(mode.label)), roomy ? mode.detail : `${mode.label} : ${mode.detail}`,
        RUNTIME_MODES.map((one) => ({ label: one.label, detail: one.detail, icon: one.icon, checked: one.id === runtimeMode, run: (cx) => this.host.choose({ runtimeMode: one.id }, cx) })), 300))
      .child(this.picker("model", t, h_flex().gap(5).items_center().when(fast === true, (el) => el.child(icon("zap", 13, t.warning))).child(compared.length > 1 ? `${compared.length} modèles` : modelName(model, models)).when(Boolean(effort) && preference("effortLook") === "symbol", (el) => el.child(effortBars(effort, t))).when(Boolean(effort) && roomy && preference("effortLook") === "text", (el) => el.child(div().text_color(t.faint).child(EFFORT_LABELS[effort]))), compared.length > 1 ? compared.map((id) => modelName(id, models)).join(", ") : "Modèle et effort", (close) => this.modelMenu.render(models, { model, effort, fast, compared }, close, t, { canCompare: isNew, hasDigits: true })))
      .child(this.mainButton(t, { running, elsewhere }));
  }

  stashItems() {
    const now = Date.now();
    return [
      { title: "Mis de côté" },
      ...stashed().map((message) => ({ label: message.text.trim().split("\n")[0] || plural(message.attachments.length, "fichier"), detail: ago(new Date(message.at).toISOString(), now), icon: "message-square", run: (cx) => this.unstash(message, cx) })),
      "separator",
      { label: "Tout jeter", icon: "trash-2", danger: true, run: () => emptyStash() },
    ];
  }

  /** `items` are those of a menu, or a function of close(cx) that draws the whole surface. */
  picker(id, t, face, hint, items, width = 260, corner = "bottom_right") {
    const close = (cx) => { this.showMenu(null); cx.notify(); };
    const open = this.menu === id;
    const trigger = h_flex().id(`${id}-picker`).h(28).px(8).gap(4).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.row).text_color(t.muted).cursor_pointer().tooltip(hint)
      .when(open, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => { cx.stop_propagation(); this.openMenu(id, cx); })
      .child(face).child(icon("chevron-down", 12));
    return popover(`${id}-popover`, trigger, open ? (typeof items === "function" ? items(close) : menuSurface(`${id}-menu`, t, items, close, { width })) : null, close, { corner });
  }

  mainButton(t, { running, elsewhere }) {
    const action = sendAction({ running, elsewhere, hasContent: this.hasContent() });
    const { isNew } = this.host.status();
    const [enter, other] = entersLine() ? ["Cmd+Entrée", null] : ["Entrée", "Cmd+Entrée"];
    const alsoWith = (words) => (other === null ? "" : `. ${other} : ${words}`);
    const looks = {
      stop: { icon: "square", hint: "Arrêter Claude (Échap)", press: (cx) => this.host.stop(cx) },
      queue: { icon: "arrow-up", hint: this.steersFirst ? `Orienter Claude maintenant (${enter})${alsoWith("attendre la fin du tour")}` : `Mettre en file d'attente (${enter})${alsoWith("l'envoyer dans le tour en cours")}`, press: (cx) => this.submit(cx, { steer: this.steersFirst }) },
      send: { icon: "arrow-up", hint: `Envoyer (${enter})${alsoWith(isNew ? "lancer et préparer un autre thread" : "envoyer et passer au thread qui t'attend")}`, press: (cx) => this.submit(cx) },
      blocked: { icon: "arrow-up", hint: "Ce thread tourne dans un autre programme", press: null },
      none: { icon: "arrow-up", hint: "Écris un message", press: null },
    };
    const look = looks[action];
    const stopping = action === "stop";
    return h_flex().gap(4).flex_none().items_center()
      .when(action === "queue", (el) => el.child(iconButton("stop-beside", "square", "Arrêter Claude", t, (cx) => this.host.stop(cx))))
      .when(action === "send" && !isNew, (el) => el.child(iconButton("send-next", "corner-down-right", "Envoyer et passer au thread qui t'attend (Cmd+Entrée)", t, (cx) => this.submit(cx, { then: "next" }))))
      .child(h_flex().id("send").size(30).flex_none().items_center().justify_center().rounded_full().tooltip(look.hint)
        .bg(stopping ? t.foreground : t.primary).text_color(stopping ? t.background : t.primaryForeground)
        .when(look.press === null, (el) => el.opacity(0.4))
        .when(look.press !== null, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_event, cx) => { cx.stop_propagation(); look.press(cx); }))
        .child(icon(look.icon, stopping ? 12 : 16)));
  }
}

const entersLine = () => preference("sendKey") === "newline";

const EFFORT_BARS = Object.keys(EFFORT_LABELS);
/** The effort as five bars that rise, those reached lit. */
function effortBars(effort, t) {
  const reached = EFFORT_BARS.indexOf(effort);
  return h_flex().id("effort-bars").h(14).gap(2).items_end().tooltip(`Effort : ${EFFORT_LABELS[effort]}`).children(EFFORT_BARS.map((_one, index) => div().w(3).h(4 + index * 2).rounded_full().bg(index <= reached ? t.info : t.borderStrong)));
}

/** What a text cites, from its end so that each place stays right while the ones after it change. */
const citations = (text) => [
  ...mentionsIn(text).map(({ path, start, end }) => ({ kind: "file", label: baseName(path), start, end })),
  ...threadsIn(text).map(({ title, start, end }) => ({ kind: "thread", label: title, start, end })),
  ...pullsIn(text).map(({ number, start, end }) => ({ kind: "pull", label: `#${number}`, start, end })),
].sort((a, b) => b.start - a.start);
const CITED_ICONS = { file: "file", thread: "message-square", pull: "git-pull-request" };

/** A file, a thread or a pull request cited inside the text: its name on a tint, no taller than the line. */
const mentionChip = ({ token, selected }, t) => h_flex().h(20).px(5).gap(3).items_center().rounded(RADIUS.sm).bg(selected ? t.primary : withAlpha(t.info, 0.16)).text_color(selected ? t.primaryForeground : t.info).text_size(TEXT.row)
  .child(icon(CITED_ICONS[token.id.split(":")[0]] ?? "file", 11)).child(token.label ?? token.text);

/** A limit close to its end, where the next message is written. */
const limitLabel = (limit, t, showsFigures) => h_flex().id("limit-near").h(28).px(6).gap(5).flex_none().items_center().text_size(TEXT.note).text_color(t[usageTone(limit.usedPercent)])
  .tooltip(`Limite « ${limit.label} » utilisée à ${Math.round(limit.usedPercent)} %`).child(icon("gauge", 13)).when(showsFigures, (el) => el.child(`${limit.label} ${Math.round(limit.usedPercent)} %`));

const RING = 18;
const RING_LINE = 2.5;

const ringPoint = (share, radius) => [RING / 2 + radius * Math.sin(share * 2 * Math.PI), RING / 2 - radius * Math.cos(share * 2 * Math.PI)];

/** An arc from the top, clockwise, `share` (0 to 1) of the way round: two halves, since one arc cannot close a circle. */
function arc(share, color) {
  const radius = (RING - RING_LINE) / 2;
  const path = PathBuilder.stroke(RING_LINE).move_to(...ringPoint(0, radius)).arc_to(radius, radius, 0, false, true, ...ringPoint(Math.min(share, 0.5), radius));
  if (share > 0.5) path.arc_to(radius, radius, 0, false, true, ...ringPoint(share, radius));
  return window.paint_path(path.build(), color).absolute().left(0).top(0).size(RING);
}

/** How full the context is: a ring and its share, orange then red near the end. */
export function contextMeter(context, t, showsFigures = true) {
  const percent = Math.round(context.percent);
  const tone = usageTone(percent);
  const color = tone ? t[tone] : t.muted;
  return h_flex().id("context-meter").h(28).px(6).gap(6).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.note).text_color(color)
    .tooltip(`Contexte : ${tokenCount(context.usedTokens)} jetons sur ${tokenCount(context.maxTokens)}`)
    .child(div().relative().size(RING).flex_none().child(arc(1, withAlpha(t.muted, 0.25))).when(percent > 0, (el) => el.child(arc(percent / 100, color))))
    .when(showsFigures, (el) => el.child(`${percent} %`));
}
