// Worktrees that can go: what the engine found, those the person picks, and one question that names everything that
// would leave the disk, the files git ignores (.env, node_modules…) included. Nothing goes without that question.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";
import { badge, button, skeletonLine } from "../ui/controls.js";
import { baseName, plural, tildePath } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { CODE_LINE, RADIUS, TEXT, monoFont } from "../ui/tokens.js";
import { bindDialogKeys, checkLine, checkMark, dialogLayer } from "./git-dialogs-parts.js";
import { note, settingsGroup } from "./settings-page.js";
import { execHome } from "../client.js";

const SHOWN_FIRST = 30;
const REASONS = { settled: "Threads classés", merged: "Pull request fusionnée" };

export class WorktreeCleanup {
  constructor(engine) {
    this.engine = engine;
    /** WorktreeReport[], null before the first answer. */
    this.found = null;
    this.problem = null;
    this.isReading = false;
    this.isRemoving = false;
    this.isAsking = false;
    this.picked = new Set();
    this.showsAll = false;
    /** The person ticked that the files kept nowhere else may be lost. */
    this.hasAccepted = false;
  }

  load(cx) {
    if (this.isReading) return;
    this.isReading = true;
    this.problem = null;
    cx.spawn(async (cx) => {
      try {
        this.found = (await this.engine.rpc("worktree.report")).worktrees;
        const removable = new Set(this.found.filter((one) => one.removable).map(({ folder }) => folder));
        this.picked = new Set([...this.picked].filter((folder) => removable.has(folder)));
      } catch (error) {
        this.problem = error.message;
      }
      this.isReading = false;
      cx.notify();
    });
    cx.notify();
  }

  get removable() { return (this.found ?? []).filter((one) => one.removable); }
  get chosen() { return this.removable.filter(({ folder }) => this.picked.has(folder)); }

  flip({ folder }, cx) {
    if (!this.picked.delete(folder)) this.picked.add(folder);
    cx.notify();
  }

  flipAll(cx) {
    const { removable } = this;
    this.picked = this.picked.size === removable.length ? new Set() : new Set(removable.map(({ folder }) => folder));
    cx.notify();
  }

  ask(cx) {
    if (this.chosen.length === 0) return;
    bindDialogKeys(cx);
    this.hasAccepted = false;
    this.isAsking = true;
    cx.notify();
  }

  get losesFiles() { return this.chosen.some(({ losesForGood }) => losesForGood.length > 0); }

  remove(cx) {
    if (this.isRemoving || (this.losesFiles && !this.hasAccepted)) return;
    this.isRemoving = true;
    const worktrees = this.chosen.map(({ folder, head, losesForGood }) => ({ folder, head, losesForGood }));
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { results } = await this.engine.rpc("worktree.remove", { worktrees });
        const kept = results.filter(({ removed }) => !removed);
        const gone = results.length - kept.length;
        if (gone > 0) notify({ title: `${plural(gone, "worktree supprimé", "worktrees supprimés")}`, body: "Les branches restent.", level: "success" });
        if (kept.length > 0) notify({ title: `${plural(kept.length, "worktree gardé", "worktrees gardés")}`, body: kept.map(({ folder, problem }) => `${baseName(folder)} : ${problem}`).join("\n"), level: "warning" });
        this.picked.clear();
      } catch (error) {
        notify({ title: "Rien n'a été supprimé", body: error.message, level: "error" });
      }
      this.isRemoving = false;
      this.isAsking = false;
      this.load(cx);
    });
  }

  close(cx) {
    if (this.isRemoving) return;
    this.isAsking = false;
    cx.notify();
  }

  /** Every folder that would go, with what git does not keep a copy of. */
  dialog(t) {
    const { chosen } = this;
    const names = (list, color) => div().w_full().whitespace_normal().font_family(monoFont()).text_size(TEXT.small).line_height(CODE_LINE).text_color(color).child(list.join("   "));
    const content = v_flex().gap(12)
      .children(chosen.map(({ folder, branch, ignored, losesForGood }) => v_flex().w_full().p(10).gap(6).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.card)
        .child(div().whitespace_normal().text_size(TEXT.row).font_medium().child(tildePath(folder, execHome())))
        .child(note(branch ? `La branche « ${branch} » reste.` : "Sans branche : ses commits restent dans le dépôt un temps.", t))
        .when(losesForGood.length > 0, (el) => el.child(div().text_size(TEXT.note).font_medium().text_color(t.error).child("Perdus pour de bon, git ne les garde nulle part :")).child(names(losesForGood, t.foreground)))
        .children(othersIgnored({ ignored, losesForGood }).map((list) => v_flex().gap(4).child(note("Partent aussi, mais se refont :", t)).child(names(list, t.muted))))))
      .when(this.losesFiles, (el) => el.child(checkLine("cleanup-accept", "J'accepte de perdre ces fichiers pour de bon", this.hasAccepted, t, (cx) => { this.hasAccepted = !this.hasAccepted; cx.notify(); })));
    const footer = h_flex().gap(8)
      .child(button("cleanup-cancel", "Annuler", "ghost", t, (cx) => this.close(cx), { disabled: this.isRemoving }))
      .child(button("cleanup-confirm", this.isRemoving ? "Suppression…" : `Supprimer ${plural(chosen.length, "worktree")}`, "danger", t, (cx) => this.remove(cx), { disabled: this.isRemoving || (this.losesFiles && !this.hasAccepted), icon: "trash-2" }));
    return dialogLayer("cleanup-dialog", { title: `Supprimer ${plural(chosen.length, "worktree")} ?`, description: "Les dossiers quittent le disque tout de suite, sans passer par la corbeille.", width: 560, content, footer, onClose: (cx) => this.close(cx) }, t);
  }
}

/** The ignored files that can be made again, as a list of one list, empty without any. The engine names 20 at most. */
function othersIgnored({ ignored, losesForGood }) {
  const others = ignored.filter((name) => !losesForGood.includes(name));
  return others.length > 0 ? [others] : [];
}

export function worktreesReport(page, t) {
  const cleanup = page.worktrees;
  const { found, removable, chosen } = cleanup;
  const threads = new Map(page.engine.shell.threads.map((thread) => [thread.id, thread.title]));
  const projects = new Map(page.engine.shell.projects.map((project) => [project.id, project.name]));
  const listed = (found ?? []).slice(0, cleanup.showsAll ? undefined : SHOWN_FIRST);
  const line = (one, index) => h_flex().id(`worktree-${index}`).w_full().px(16).py(10).gap(12).items_start()
    .when(one.removable, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => cleanup.flip(one, cx)))
    .child(div().pt(2).child(one.removable ? checkMark(`pick-worktree-${index}`, cleanup.picked.has(one.folder) ? "on" : "off", t, (cx) => cleanup.flip(one, cx)) : icon("lock", 14, t.faint)))
    .child(v_flex().flex_1().min_w(0).gap(3)
      .child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().font_medium().child(baseName(one.folder))).children(one.doneBecause.map((reason) => badge(REASONS[reason], t.success))))
      .child(div().truncate().text_size(TEXT.note).text_color(t.muted).child([projects.get(one.project), one.branch, one.threads.map((id) => threads.get(id)).filter(Boolean).join(", ")].filter(Boolean).join(" · ")))
      .when(one.obstacles.length > 0, (el) => el.child(div().whitespace_normal().text_size(TEXT.note).text_color(t.warning).child(one.obstacles.join(" · "))))
      .when(one.removable && one.losesForGood.length > 0, (el) => el.child(div().truncate().text_size(TEXT.note).text_color(t.warning).child(`Perdrait pour de bon : ${one.losesForGood.join(", ")}`))));
  const rows = cleanup.problem !== null ? [div().p(16).text_color(t.error).whitespace_normal().child(cleanup.problem)]
    : found === null ? [v_flex().p(16).gap(12).child(skeletonLine(260, t)).child(skeletonLine(200, t))]
      : found.length === 0 ? [div().p(16).text_color(t.muted).child("Aucun worktree sur ce Mac.")]
        : [...(removable.length > 0 ? [h_flex().w_full().h(44).px(16).gap(12).items_center()
          .child(checkMark("pick-all-worktrees", chosen.length === 0 ? "off" : chosen.length === removable.length ? "on" : "some", t, (cx) => cleanup.flipAll(cx)))
          .child(div().flex_1().text_color(t.muted).child(`${plural(removable.length, "worktree peut", "worktrees peuvent")} partir`))
          .child(button("remove-worktrees", chosen.length === 0 ? "Supprimer…" : `Supprimer ${chosen.length}…`, "danger", t, (cx) => cleanup.ask(cx), { height: 24, disabled: chosen.length === 0 }))] : []),
        ...listed.map(line),
        ...(found.length > listed.length ? [h_flex().w_full().h(44).px(12).items_center().child(button("all-worktrees", `Afficher les ${found.length - listed.length} autres`, "ghost", t, (cx) => { cleanup.showsAll = true; cx.notify(); }, { height: 24 }))] : [])];
  const action = cleanup.isReading ? h_flex().h(28).gap(6).items_center().text_color(t.muted).child(spinner(14)).child("Lecture…") : button("reread-worktrees", "Relire", "ghost", t, (cx) => cleanup.load(cx), { icon: "refresh-cw" });
  return settingsGroup("worktrees-report", "À nettoyer", t, { description: "Ceux dont le travail est fini d'abord. Rien n'est supprimé sans ta confirmation, et les branches restent.", action, rows });
}
