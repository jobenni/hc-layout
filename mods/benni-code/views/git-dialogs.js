// The commit and « create a pull request » dialogs, for any view that shows a folder (details card, diff, chat).
//
//   this.dialog = openCommitDialog(cx, this.engine, { folder, message?, push?, onDone?, onClose });
//   this.dialog = openPullRequestDialog(cx, this.engine, { folder, title?, onDone?, onClose });
//
//   folder    the checkout or worktree git works in: a thread's `summary.folder`, a project's `folder`
//   message   what the message starts with; push: false leaves « Pousser ensuite » unchecked (checked by default)
//   title     the pull request's title to start with; without it, the only commit's or the branch's name
//   onDone    (result, cx) once git has answered: { pushed, branch } after a commit, { url } after a pull request.
//             Read git.status again there. The dialog has said it in a notification and closes itself.
//   onClose   (cx) every time the dialog goes, done or not: `this.dialog = null; cx.notify();`
//
// Open them from an event (a click, a command), never from render. Draw the dialog last in an element that is
// relative() and as large as the place it may cover, such as the view's root:
//
//   .when(this.dialog !== null, (el) => el.child(this.dialog.render(t)))
//
// Escape, the cross and a press outside close it; Cmd+Enter does the main action. While git works it stays open.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, TextareaState } from "gpui-base";
import { notify } from "herdr";
import { badge, button, notice } from "../ui/controls.js";
import { diffStat } from "../ui/diff.js";
import { baseName, plural, tildePath } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { CODE_LINE, RADIUS, TEXT, monoFont } from "../ui/tokens.js";
import { branchFrom, commitRequest, fileState, localName, pullRequestDraft, selectionState } from "./git-dialogs-model.js";
import { bindDialogKeys, checkLine, checkMark, dialogLayer, field } from "./git-dialogs-parts.js";
import { patchCounts } from "./pull-requests-patch.js";
import { execHome } from "../client.js";

const FILES_TALLEST = 210;
/** Files listed one by one: a longer list would take more time than Herdr gives a render. */
const FILES_LISTED = 200;
const COMMITS_SHOWN = 8;

/** What both dialogs share: the folder's status, one git action at a time, and the way out. */
class GitDialog {
  constructor(engine, { folder, onDone = () => {}, onClose }) {
    Object.assign(this, { engine, folder, onDone, onClose });
    this.status = null;
    this.defaultBranch = null;
    this.commits = [];
    this.problem = null;
    this.busy = null;
    this.closed = false;
  }

  close(cx) {
    if (this.busy) return;
    this.leave(cx);
  }

  leave(cx) {
    if (this.closed) return;
    this.closed = true;
    this.onClose(cx);
    cx.notify();
  }

  /** `read` (each dialog has its own) fills what it shows; a failure is written in it, with a way to try again. */
  load(cx) {
    this.problem = null;
    cx.spawn(async (cx) => {
      try {
        await this.read(cx);
      } catch (error) {
        this.problem = error.message;
      }
      cx.notify();
    });
  }

  /** Runs `steps(cx)`, which gives { title, result }; a failure keeps the dialog and what was typed. */
  /** Claude writes from the diff; the person reads and changes it before anything is done. */
  propose(cx, method, params, put) {
    if (this.busy) return;
    this.busy = "draft";
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        put(await this.engine.rpc(method, { folder: this.folder, ...params }));
      } catch (error) {
        this.problem = error.message;
      }
      this.busy = null;
      cx.notify();
    });
  }

  proposal(id, label, onPress, disabled, t) {
    const isWriting = this.busy === "draft";
    return h_flex().gap(8).items_center().child(button(id, isWriting ? "Claude écrit…" : label, "outline", t, onPress, { icon: "wand-sparkles", height: 24, disabled: disabled || this.busy !== null, hint: "Écrit par Haiku à partir du diff. Rien n'est envoyé." })).when(isWriting, (el) => el.child(spinner(13, t.info)));
  }

  work(cx, name, steps) {
    if (this.busy) return;
    this.busy = name;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { title, result } = await steps(cx);
        this.busy = null;
        notify({ title, level: "success", timeout: 3000 });
        this.leave(cx);
        this.onDone(result, cx);
      } catch (error) {
        this.busy = null;
        this.problem = error.message;
      }
      cx.notify();
    });
  }

  get onDefaultBranch() {
    return this.defaultBranch !== null && this.status?.branch === this.defaultBranch;
  }

  async readBranch() {
    const { base, commits } = await this.engine.rpc("git.commits", { folder: this.folder });
    this.defaultBranch = localName(base);
    this.commits = commits;
  }

  facts(t) {
    const fact = (name, value) => h_flex().gap(8).items_center().text_size(TEXT.row).child(div().w(64).flex_none().text_color(t.muted).child(name)).child(value);
    return v_flex().gap(4)
      .child(fact("Dossier", div().min_w(0).truncate().font_medium().child(tildePath(this.folder, execHome()))))
      .child(fact("Branche", h_flex().flex_1().min_w(0).gap(8).items_center().child(icon("git-branch", 13, t.muted)).child(div().min_w(0).truncate().font_medium().child(this.status.branch ?? "HEAD détaché"))
        .when(this.onDefaultBranch, (el) => el.child(badge("Branche par défaut", t.warning)))));
  }

  waiting(t) {
    return this.problem !== null ? notice("git-dialog-unread", this.problem, "error", t, { action: button("git-dialog-retry", "Réessayer", "outline", t, (cx) => { this.load(cx); cx.notify(); }, { height: 24 }) })
      : h_flex().h(80).justify_center().items_center().gap(8).text_size(TEXT.row).text_color(t.muted).child(spinner(14)).child("Lecture du dossier…");
  }

  problemLine(t) {
    return notice("git-dialog-problem", this.problem, "error", t);
  }
}

class CommitDialog extends GitDialog {
  constructor(engine, { message = "", push = true, ...rest }) {
    super(engine, rest);
    this.excluded = new Set();
    this.counts = new Map();
    this.push = push;
    this.branchField = null;
    this.message = TextareaState.new({ value: message, placeholder: "Message du commit", rows: 3 });
    this.message.set_auto_grow(3, 8);
    this.message.on("change", (_event, cx) => cx.notify());
  }

  async read(cx) {
    this.status = (await this.engine.rpc("git.status", { folder: this.folder })).status;
    cx.notify();
    // Only details: without them the dialog still commits.
    await Promise.allSettled([
      this.readBranch(),
      this.engine.rpc("git.diff", { folder: this.folder, scope: "working" }).then(({ patch }) => { this.counts = patchCounts(patch); }),
    ]);
  }

  get canCommit() {
    return this.status !== null && this.busy === null && this.message.value().trim() !== "" && selectionState(this.status.files, this.excluded) !== "off";
  }

  commit(cx) {
    if (!this.canCommit) return;
    const name = this.branchField?.value().trim() ?? "";
    if (this.branchField && !name) return;
    const request = commitRequest({ folder: this.folder, message: this.message.value(), files: this.status.files, excluded: this.excluded, push: this.push });
    this.work(cx, "commit", async () => {
      if (name) {
        await this.engine.rpc("git.switch", { folder: this.folder, branch: name, create: true });
        // Made: a second try, after a hook refused the commit, must not make it again.
        this.status = { ...this.status, branch: name };
        this.branchField = null;
      }
      await this.engine.rpc("git.commit", request);
      return { title: request.push ? "Commit poussé" : "Commit fait", result: { pushed: request.push, branch: this.status.branch } };
    });
  }

  proposeMessage(cx) {
    const { files } = commitRequest({ folder: this.folder, message: "", files: this.status.files, excluded: this.excluded, push: false });
    this.propose(cx, "git.draftCommit", files ? { files } : {}, ({ message }) => this.message.set_value(message));
  }

  askBranch(cx) {
    this.branchField = InputState.new({ value: branchFrom(this.message.value()), placeholder: "nom-de-la-branche" });
    this.branchField.on("change", (_event, cx) => cx.notify());
    this.branchField.focus();
    cx.notify();
  }

  flip(path, cx) {
    if (!this.excluded.delete(path)) this.excluded.add(path);
    cx.notify();
  }

  flipAll(cx) {
    this.excluded = selectionState(this.status.files, this.excluded) === "on" ? new Set(this.status.files.map(({ path }) => path)) : new Set();
    cx.notify();
  }

  render(t) {
    const nothing = this.status?.files.length === 0;
    const content = this.status === null ? this.waiting(t) : v_flex().gap(14)
      .child(this.facts(t))
      .child(nothing ? notice("git-dialog-empty", "Aucun fichier n'a changé dans ce dossier.", "info", t) : this.files(t))
      .child(field("git-dialog-message", "Message", this.message, t, { area: true }))
      .child(this.proposal("git-dialog-propose", "Proposer un message", (cx) => this.proposeMessage(cx), nothing || selectionState(this.status.files, this.excluded) === "off", t))
      .when(this.branchField !== null, (el) => el.child(field("git-dialog-branch", "Nouvelle branche", this.branchField, t)))
      .child(checkLine("git-dialog-push", "Pousser ensuite", this.push, t, (cx) => { this.push = !this.push; cx.notify(); }))
      .when(this.onDefaultBranch && this.branchField === null, (el) => el.child(notice("git-dialog-default", `Ce commit ira directement sur « ${this.status.branch} ».`, "warning", t)))
      .when(this.problem !== null, (el) => el.child(this.problemLine(t)));
    const verb = this.push ? "Commiter et pousser" : "Commiter";
    const footer = h_flex().gap(8).items_center()
      .child(button("git-dialog-cancel", "Annuler", "ghost", t, (cx) => this.close(cx), { disabled: this.busy !== null }))
      .when(this.branchField === null, (el) => el.child(button("git-dialog-new-branch", "Sur une nouvelle branche…", "outline", t, (cx) => this.askBranch(cx), { disabled: this.busy !== null || this.status === null })))
      .child(button("git-dialog-commit", this.busy === "commit" ? "En cours…" : verb, "primary", t, (cx) => this.commit(cx), { disabled: !this.canCommit, icon: "git-commit-horizontal" }));
    return dialogLayer("commit-dialog", { title: "Commiter les modifications", description: "Choisis les fichiers et écris le message.", width: 560, content, footer, onClose: (cx) => this.close(cx), onConfirm: (cx) => this.commit(cx) }, t);
  }

  files(t) {
    const { files } = this.status;
    const chosen = files.filter(({ path }) => !this.excluded.has(path));
    const others = files.slice(FILES_LISTED);
    const othersOut = others.filter(({ path }) => this.excluded.has(path)).length;
    const sum = (side) => chosen.reduce((total, { path }) => total + (this.counts.get(path)?.[side] ?? 0), 0);
    return v_flex().gap(6)
      .child(h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted)
        .child(checkMark("git-dialog-all", selectionState(files, this.excluded), t, (cx) => this.flipAll(cx)))
        .child(div().flex_1().child(chosen.length === files.length ? plural(files.length, "fichier") : `${chosen.length} sur ${plural(files.length, "fichier")}`))
        .when(chosen.length > 0 && chosen.every(({ path }) => this.counts.has(path)), (el) => el.child(diffStat(sum("added"), sum("removed"), t))))
      .child(v_flex().id("git-dialog-files").max_h(FILES_TALLEST).overflow_y_scroll().p(4).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.card)
        .children(files.slice(0, FILES_LISTED).map(({ path, state, from }, index) => {
          const out = this.excluded.has(path);
          const { letter, word } = fileState(state);
          const counts = this.counts.get(path);
          const tone = { N: t.added, A: t.added, D: t.removed, U: t.warning }[letter] ?? t.info;
          return h_flex().id(`git-dialog-file-${index}`).h(26).flex_none().px(6).gap(8).items_center().rounded(RADIUS.md).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => this.flip(path, cx))
            .tooltip(from ? `${from} → ${path} (${word})` : `${path} (${word})`)
            .child(checkMark(`git-dialog-check-${index}`, out ? "off" : "on", t, (cx) => this.flip(path, cx)))
            .child(div().w(12).flex_none().text_center().text_size(TEXT.small).font_semibold().text_color(tone).child(letter))
            .child(div().flex_none().max_w(260).truncate().text_size(TEXT.row).text_color(out ? t.muted : t.foreground).child(baseName(path)))
            .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small).text_color(t.faint).child(path.split("/").slice(0, -1).join("/")))
            .when(!out && counts !== undefined, (el) => el.child(diffStat(counts.added, counts.removed, t, { size: TEXT.small })))
            .when(out, (el) => el.child(div().flex_none().text_size(TEXT.small).text_color(t.faint).child("Exclu")));
        }))
        .when(others.length > 0, (el) => el.child(div().px(6).py(4).text_size(TEXT.note).text_color(t.muted).child(`et ${plural(others.length, "autre")}, ${othersOut === 0 ? "pris avec le reste" : "laissés de côté"}`))));
  }
}

class PullRequestDialog extends GitDialog {
  constructor(engine, { title = "", ...rest }) {
    super(engine, rest);
    this.givenTitle = title;
    this.draft = false;
    this.title = InputState.new({ value: title, placeholder: "Titre" });
    this.title.on("change", (_event, cx) => cx.notify());
    this.title.on("submit", (_event, cx) => this.create(cx));
    this.body = TextareaState.new({ placeholder: "Description, en Markdown", rows: 6 });
    this.body.set_auto_grow(6, 14);
    this.base = InputState.new({ placeholder: "Branche par défaut" });
    this.base.on("change", (_event, cx) => cx.notify());
  }

  /** The branch to merge into when the person named another one than the default. */
  get otherBase() {
    const base = this.base.value().trim();
    return base === "" || base === this.defaultBranch ? null : base;
  }

  get target() { return this.otherBase ? { base: this.otherBase } : {}; }

  proposeText(cx) {
    this.propose(cx, "git.draftPullRequest", this.target, ({ title, body }) => { this.title.set_value(title); this.body.set_value(body); });
  }

  async read() {
    const [{ status, pullRequest }] = await Promise.all([this.engine.rpc("git.status", { folder: this.folder }), this.readBranch()]);
    this.existing = pullRequest && ["open", "draft"].includes(pullRequest.state) ? pullRequest : null;
    this.status = status;
    const draft = pullRequestDraft(status.branch, this.commits, this.givenTitle);
    if (this.title.value() === this.givenTitle) this.title.set_value(draft.title);
    if (this.body.value() === "") this.body.set_value(draft.body);
  }

  /** Why no pull request can be made from here, or null. */
  get refusal() {
    if (!this.status.branch) return "HEAD est détaché : crée d'abord une branche.";
    if (this.onDefaultBranch) return `« ${this.status.branch} » est la branche par défaut : commite d'abord sur une nouvelle branche.`;
    if (this.existing) return `Cette branche a déjà la pull request #${this.existing.number}.`;
    if (this.commits.length === 0) return `Cette branche n'a aucun commit de plus que « ${this.defaultBranch} ».`;
    return null;
  }

  get canCreate() {
    return this.status !== null && this.busy === null && this.refusal === null && this.title.value().trim() !== "";
  }

  create(cx) {
    if (!this.canCreate) return;
    this.work(cx, "create", async () => {
      const { url } = await this.engine.rpc("git.createPullRequest", { folder: this.folder, title: this.title.value().trim(), body: this.body.value(), draft: this.draft, ...this.target });
      return { title: this.draft ? "Pull request créée en brouillon" : "Pull request créée", result: { url } };
    });
  }

  render(t) {
    const refusal = this.status === null ? null : this.refusal;
    const left = this.status?.files.length ?? 0;
    const content = this.status === null ? this.waiting(t) : v_flex().gap(14)
      .child(this.facts(t))
      .when(refusal !== null, (el) => el.child(notice("git-dialog-refusal", refusal, "warning", t, { action: this.existing ? button("git-dialog-existing", "Ouvrir", "outline", t, (cx) => cx.open_url(this.existing.url), { height: 24 }) : null })))
      .when(refusal === null, (el) => el
        .child(this.commitList(t))
        .when(left > 0, (body) => body.child(notice("git-dialog-left", `${plural(left, "fichier non commité restera", "fichiers non commités resteront")} hors de la pull request.`, "warning", t)))
        .child(field("git-dialog-base", "Fusionner dans", this.base, t))
        .child(this.proposal("git-dialog-propose", "Proposer le titre et la description", (cx) => this.proposeText(cx), false, t))
        .child(field("git-dialog-title", "Titre", this.title, t))
        .child(field("git-dialog-body", "Description", this.body, t, { area: true }))
        .child(checkLine("git-dialog-draft", "Créer en brouillon", this.draft, t, (cx) => { this.draft = !this.draft; cx.notify(); })))
      .when(this.problem !== null, (el) => el.child(this.problemLine(t)));
    const footer = h_flex().gap(8).items_center()
      .child(button("git-dialog-cancel", "Annuler", "ghost", t, (cx) => this.close(cx), { disabled: this.busy !== null }))
      .child(button("git-dialog-create", this.busy === "create" ? "Création…" : "Pousser et créer", "primary", t, (cx) => this.create(cx), { disabled: !this.canCreate, icon: "git-pull-request" }));
    return dialogLayer("pull-request-dialog", { title: "Créer une pull request", description: "La branche est poussée, puis la pull request s'ouvre. Sur GitHub et Azure DevOps.", width: 600, content, footer, onClose: (cx) => this.close(cx), onConfirm: (cx) => this.create(cx) }, t);
  }

  commitList(t) {
    const shown = this.commits.slice(0, COMMITS_SHOWN);
    return v_flex().gap(6)
      .child(h_flex().gap(8).text_size(TEXT.note).text_color(t.muted).child(div().flex_1().child(`${plural(this.commits.length, "commit")} de plus que « ${this.defaultBranch} »`))
        .child(diffStat(this.commits.reduce((total, one) => total + one.added, 0), this.commits.reduce((total, one) => total + one.removed, 0), t)))
      .child(v_flex().p(4).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.card)
        .children(shown.map(({ hash, subject }, index) => h_flex().id(`git-dialog-commit-${index}`).h(24).px(6).gap(10).items_center().tooltip(subject)
          .child(div().flex_none().font_family(monoFont()).text_size(TEXT.small).line_height(CODE_LINE).text_color(t.faint).child(hash.slice(0, 7)))
          .child(div().flex_1().min_w(0).truncate().text_size(TEXT.row).text_color(t.foreground).child(subject))))
        .when(this.commits.length > shown.length, (el) => el.child(div().px(6).py(3).text_size(TEXT.note).text_color(t.muted).child(`et ${plural(this.commits.length - shown.length, "autre")}`))));
  }
}

function open(Dialog, focused, cx, engine, options) {
  bindDialogKeys(cx);
  const dialog = new Dialog(engine, options);
  dialog.load(cx);
  cx.notify();
  cx.timer.after(30, () => { if (!dialog.closed) dialog[focused].focus(); });
  return dialog;
}

export const openCommitDialog = (cx, engine, options) => open(CommitDialog, "message", cx, engine, options);
export const openPullRequestDialog = (cx, engine, options) => open(PullRequestDialog, "title", cx, engine, options);
