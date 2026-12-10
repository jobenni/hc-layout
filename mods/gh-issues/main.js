import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { spaces, panes, agents, terminals, focused, exec, theme, window, layout, props, run, shared, setShared, openOverlay, checking } from "herdr";
import { readWorktrees, issueBranchNumber, hasUncommittedChanges, removeWorktreeAndBranch } from "./git.js";
import { forgeOf, checksSummary, isPullRequestFinished } from "./forge.js";
import { issueLaunchTarget, sessionAgent } from "./cockpit-launch.js";
import { withAlpha, button, iconButton, segmented, pill, countPill, notice, groupLabel, emptyState, skeletonBar } from "./kit.js";

const REFRESH_EVERY_MS = 30000;
const ICONS = "mods/gh-issues/icons";
const SPINNER = "mods/workspace-chrome/spinner.svg";
const BRANCH = "mods/workspace-chrome/git-branch.svg";
// benni-cockpit's « + Claude » dialog, opened exactly as the Cockpit opens it (same props, one store),
// prefilled through its target key; benni-cockpit's worker runs the launch.
const COCKPIT_LAUNCH_TARGET_KEY = "benni.cockpit.launchTarget";
const COCKPIT_LAUNCH_DIALOG = { mod: "benni-cockpit", kind: "dialog", width: 600, height: 580, props: { role: "launch" } };
const COCKPIT_TASKS_KEY = "benni.machines.tasks";
const PR_STATE_LABEL = { OPEN: "ouverte", MERGED: "fusionnée", CLOSED: "fermée" };
const SPACE_CLOSE_WAIT_MS = 10000;
const BUSY_AGENT_STATUSES = new Set(["working", "blocked"]);

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, branch: pane?.branch ?? space?.branch ?? null };
}

function isInside(folder, root) {
  return Boolean(folder) && (folder === root || folder.startsWith(`${root}/`));
}

function isSpaceIn(space, folder) {
  return isInside(space.folder, folder)
    || space.tabs.some((tab) => panes().some((p) => p.tab === tab.id && isInside(p.cwd, folder)));
}

function spaceShowing(folder) {
  return spaces().find((s) => isSpaceIn(s, folder));
}

function spacesIn(folder, on) {
  return spaces().filter((s) => (s.machine ?? null) === (on ?? null) && isSpaceIn(s, folder));
}

function terminalsOf(spaceList) {
  const tabs = new Set(spaceList.flatMap((s) => s.tabs.map((tab) => tab.id)));
  return panes().filter((p) => p.terminal && tabs.has(p.tab));
}

function busyAgentCount(spaceList) {
  const inThoseSpaces = new Set(terminalsOf(spaceList).map((p) => p.pane));
  return agents().filter((a) => inThoseSpaces.has(a.pane) && BUSY_AGENT_STATUSES.has(a.status)).length;
}

// Shown when this copy is a pane, or when its block is the active child of a visible stack.
function isBlockShown(node, hiddenAbove = false) {
  if (!node || typeof node !== "object") return false;
  const hidden = hiddenAbove || node.hidden === true;
  for (const child of node.children ?? []) {
    if (child.content?.mod === "gh-issues") {
      const isActiveInStack = node.type !== "stack" || node.active === child.id;
      if (!hidden && !child.hidden && isActiveInStack) return true;
    } else if (isBlockShown(child, hidden)) return true;
  }
  return false;
}

function pullRequestLook(pr, t) {
  if (pr.state === "MERGED") return { icon: `${ICONS}/pr-merged.svg`, color: t.ansi5 };
  if (pr.state === "CLOSED") return { icon: `${ICONS}/pr-closed.svg`, color: t.ansi1 };
  if (pr.isDraft) return { icon: `${ICONS}/pr-draft.svg`, color: t.dim };
  return { icon: `${ICONS}/pr-open.svg`, color: t.ansi2 };
}

// "Johan BONASSI" gives JB; a single word, like a GitHub login, gives its first two letters.
function initialsOf(name) {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.replace(/[^A-Za-z0-9]/g, "").slice(0, 2);
  return letters.toUpperCase() || "?";
}
// The app's own opener on macOS and Windows; under Linux it may run inside WSL, where
// xdg-open has nothing to hand the URL to, so Windows' browser gets it instead.
const OPEN_ON_LINUX = 'if grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then command -v wslview >/dev/null 2>&1 && exec wslview "$1"; exec explorer.exe "$1"; fi; exec xdg-open "$1"';
const openUrl = (url, cx) => {
  if (!url) return;
  if (window()?.platform === "linux") exec("sh", ["-c", OPEN_ON_LINUX, "sh", url]);
  else cx.open_url(url);
};

export default class GhIssues extends View {
  init(_props, cx) {
    this.repo = null;
    this.forge = null;
    this.viewer = null;
    this.issues = [];
    this.scope = null;
    this.sessions = new Map();
    this.linkedWorktrees = [];
    this.pullRequests = new Map();
    this.uncommitted = new Set();
    this.cleanupConfirming = null;
    this.cleaningPath = null;
    this.cleanupReport = "";
    this.assigning = null;
    this.loading = false;
    this.error = "";
    this.note = "";
    this.cwd = undefined;
    this.onlyMine = false;
    try { this.onlyMine = localStorage.getItem("onlyMine") === "true"; } catch {}
    if (checking()) return;
    cx.timer.every(REFRESH_EVERY_MS, (cx) => {
      if (window()?.visible !== false && this.isShown()) { this.refresh(cx, { withGithub: true }); cx.notify(); }
    });
  }

  isShown() {
    return Boolean(props()?.pane) || isBlockShown(layout());
  }

  refresh(cx, { withGithub }) {
    if (this.loading) return;
    const { cwd, on, branch } = location();
    if (!cwd) { this.repo = null; this.forge = null; this.issues = []; this.scope = null; this.error = "Aucun dossier"; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const worktrees = await readWorktrees(cwd, on);
        const main = worktrees[0]?.path;
        const repoChanged = main !== this.repo?.main || on !== this.repo?.on;
        this.repo = { main, name: main?.split("/").pop(), on };
        if (repoChanged || !this.forge) { this.forge = await forgeOf(main, on); this.viewer = null; }
        const forge = this.forge;
        this.linkedWorktrees = worktrees.slice(1).filter((w) => w.branch);
        this.sessions = new Map(this.linkedWorktrees
          .map((w) => [issueBranchNumber(w.branch), w])
          .filter(([number]) => number !== null));
        if (repoChanged) { this.issues = []; this.scope = null; this.pullRequests = new Map(); this.cleanupConfirming = null; this.cleanupReport = ""; }
        if (withGithub || repoChanged) {
          // A merged or closed PR stays so: its branch is not asked again.
          const finished = new Map([...this.pullRequests].filter(([, pr]) => isPullRequestFinished(pr)));
          const branches = [branch, ...this.linkedWorktrees.map((w) => w.branch)].filter((b) => !finished.has(b));
          const [{ issues, scope }, pullRequests, viewer] = await Promise.all([
            forge.readOpenIssues(),
            forge.readPullRequests(branches),
            this.viewer ?? forge.readViewer().catch(() => null),
          ]);
          this.issues = issues;
          this.scope = scope;
          this.pullRequests = new Map([...finished, ...pullRequests]);
          this.viewer = viewer;
        }
        this.uncommitted = await this.findUncommitted(this.finishedWorktrees(), on);
        this.error = "";
      } catch (error) {
        this.error = String(error?.message ?? error);
        if (/not a git repository/i.test(this.error)) { this.repo = null; this.forge = null; this.issues = []; this.scope = null; this.error = "Pas un dépôt Git"; }
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  // The Cockpit owns launches: its dialog opens on this issue (task, worktree issue-<N>-<slug>, space, Claude).
  launch(issue) {
    if (!this.repo?.main || !this.forge) return;
    setShared(COCKPIT_LAUNCH_TARGET_KEY, issueLaunchTarget(issue, { machine: this.repo.on, repoMain: this.repo.main, prompt: this.forge.workPrompt(issue) }));
    openOverlay(COCKPIT_LAUNCH_DIALOG);
  }

  toggleSelfAssigned(issue, cx) {
    const isAssigned = this.isAssignedToViewer(issue);
    this.assigning = issue.number;
    this.note = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        issue.assignees = await this.forge.setSelfAssigned(issue, this.viewer, !isAssigned);
      } catch (error) {
        this.note = `Affectation impossible : ${error?.message ?? error}`;
      } finally {
        this.assigning = null;
        cx.notify();
      }
    });
  }

  toggleOnlyMine(cx) {
    this.onlyMine = !this.onlyMine;
    try { localStorage.setItem("onlyMine", String(this.onlyMine)); } catch {}
    cx.notify();
  }

  shownIssues() {
    return this.onlyMine ? this.issues.filter((issue) => this.isAssignedToViewer(issue)) : this.issues;
  }

  isAssignedToViewer(issue) {
    return Boolean(this.viewer) && (issue.assignees ?? []).some((a) => a.id === this.viewer.id);
  }

  // The agent of the Cockpit task on the session's branch, else the space showing the worktree, else a new one there.
  openSession(session) {
    const agent = sessionAgent(shared(COCKPIT_TASKS_KEY), this.repo?.on ?? null, session.branch, agents(), terminals());
    if (agent) return run("pane.focus", { pane: agent.pane });
    const space = spaceShowing(session.path);
    if (space) run("space.select", { id: space.id });
    else run("space.new", { folder: session.path, machine: this.repo?.on ?? "" });
  }

  // Linked worktrees whose PR is merged or closed: what is left to clean up.
  finishedWorktrees() {
    return this.linkedWorktrees.filter((w) => isPullRequestFinished(this.pullRequests.get(w.branch)));
  }

  async findUncommitted(worktrees, on) {
    const dirty = await Promise.all(worktrees.map((w) =>
      w.isFolderMissing ? false : hasUncommittedChanges(w.path, on).catch(() => true)));
    return new Set(worktrees.filter((_w, index) => dirty[index]).map((w) => w.path));
  }

  cleanableWorktrees() {
    return this.finishedWorktrees().filter((w) => !this.uncommitted.has(w.path));
  }

  // Each worktree in turn: its spaces close (and their terminals end), then the worktree and its
  // branch go. Changes made since the last refresh stop that one, not the others.
  cleanUp(paths, cx) {
    const { main, on } = this.repo ?? {};
    const worktrees = this.cleanableWorktrees().filter((w) => paths.includes(w.path));
    if (!main || !worktrees.length) return;
    this.cleanupConfirming = null;
    this.cleanupReport = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const removed = [], kept = [], failed = [];
      for (const worktree of worktrees) {
        this.cleaningPath = worktree.path;
        cx.notify();
        try {
          if (!worktree.isFolderMissing && await hasUncommittedChanges(worktree.path, on)) throw new Error("modifications non commitées");
          const closing = spacesIn(worktree.path, on);
          const closingTerminals = new Set(terminalsOf(closing).map((p) => p.terminal));
          for (const space of closing) run("space.close", { id: space.id, confirmed: true });
          const deadline = Date.now() + SPACE_CLOSE_WAIT_MS;
          while (terminals().some((k) => k.state === "live" && closingTerminals.has(k.address))) {
            if (Date.now() >= deadline) throw new Error("les terminaux du space ne se sont pas arrêtés");
            await cx.sleep(50);
          }
          const whyBranchKept = await removeWorktreeAndBranch(main, worktree, this.pullRequests.get(worktree.branch), on);
          (whyBranchKept ? kept : removed).push(worktree.branch);
        } catch (error) {
          failed.push(`${worktree.branch} (${error?.message ?? error})`);
        }
      }
      this.cleaningPath = null;
      this.cleanupReport = [
        removed.length && `${removed.length} nettoyé${removed.length > 1 ? "s" : ""}`,
        kept.length && `branche gardée, commits absents de la PR : ${kept.join(", ")}`,
        failed.length && `échec : ${failed.join(", ")}`,
      ].filter(Boolean).join(" · ");
      cx.notify();
      this.refresh(cx, { withGithub: false });
    });
  }

  render(cx) {
    const here = location();
    if (here.cwd !== this.cwd) {
      this.cwd = here.cwd;
      if (!checking()) this.refresh(cx, { withGithub: false });
    }
    const t = theme();
    if (checking()) return this.checkViews(t);
    const currentPr = here.branch ? this.pullRequests.get(here.branch) : null;
    return this.panel(currentPr, this.shownIssues(), t);
  }

  panel(currentPr, issues, t) {
    const showsWorktrees = this.finishedWorktrees().length > 0 || Boolean(this.cleanupReport);
    return v_flex().id("gh-issues").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(this.header(t))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("gh-issues-list").absolute().inset_0().overflow_y_scroll().px(6).pt(6).pb(10).gap(6)
          .when(Boolean(this.note), (el) => el.child(div().px(2).child(notice("gh-issues-note", this.note, t.ansi1, { icon: `${ICONS}/circle-alert.svg` }))))
          .when(Boolean(currentPr), (el) => el.child(this.currentSessionCard(currentPr, t)))
          .when(showsWorktrees, (el) => el.child(this.worktreesSection(t)))
          .child(this.issueList(issues, t)))
        .child(Scrollbar.vertical("gh-issues-list").absolute().inset_0()));
  }

  issueList(issues, t) {
    if (issues.length) {
      return v_flex().gap(1)
        .when(Boolean(this.note) || this.finishedWorktrees().length > 0, (el) => el.child(div().px(8).pt(4).pb(2).child(groupLabel("Ouvertes", t, { count: issues.length }))))
        .children(issues.map((issue) => this.issueRow(issue, t)));
    }
    if (this.loading && !this.error) return this.skeletonRows(t);
    if (this.error) {
      return v_flex().p(6).gap(10).items_start()
        .child(notice("gh-issues-error", this.error, t.ansi1, { icon: `${ICONS}/circle-alert.svg` }))
        .child(button("gh-issues-retry", "Réessayer", "plain", t, (cx) => { this.refresh(cx, { withGithub: true }); cx.notify(); }, { icon: `${ICONS}/refresh.svg` }));
    }
    const filtered = this.onlyMine && this.issues.length > 0;
    return emptyState("gh-issues-empty", filtered ? `${ICONS}/user.svg` : `${ICONS}/inbox.svg`, this.emptyText(),
      filtered ? `${this.issues.length} issue${this.issues.length > 1 ? "s" : ""} ouverte${this.issues.length > 1 ? "s" : ""} dans le dépôt.` : this.repo ? "Tout est traité ici." : "Ouvre un terminal dans un dépôt Git.", t,
      { action: filtered ? button("gh-issues-show-all", "Voir toutes les issues", "plain", t, (cx) => this.toggleOnlyMine(cx)) : null });
  }

  skeletonRows(t) {
    return v_flex().px(8).pt(6).gap(16).children([180, 140, 210, 120, 165].map((width, index) => h_flex().id(`gh-issues-skeleton-${index}`).gap(10).items_start()
      .child(div().size(14).flex_none().rounded_full().bg(t.hover))
      .child(v_flex().gap(6).child(skeletonBar(width, t)).child(skeletonBar(56, t, { height: 7 })))));
  }

  emptyText() {
    if (this.error) return this.error;
    if (this.loading) return "Chargement des issues…";
    if (!this.repo) return "Aucun dépôt";
    if (this.onlyMine && this.issues.length) return "Aucune issue ouverte ne t'est assignée";
    return this.forge?.name === "Azure DevOps" ? "Aucun work item ouvert dans le sprint en cours" : "Aucune issue ouverte";
  }

  repoLabel() {
    if (!this.repo?.name) return "";
    return [this.repo.name, this.repo.on, this.scope].filter(Boolean).join(" · ");
  }

  header(t) {
    const options = [
      { id: "all", label: "Toutes" },
      { id: "mine", label: "Mes issues", icon: `${ICONS}/user.svg`, tooltip: this.viewer ? `Assignées à ${this.viewer.name}` : null },
    ];
    return v_flex().flex_none().px(12).pt(10).pb(10).gap(8).border_b(1).border_color(t.border)
      .child(h_flex().h(26).gap(8).items_center()
        .child(svg(`${ICONS}/issue.svg`).size(15).flex_none().text_color(t.ansi2))
        .child(div().text_size(13.5).font_semibold().child(this.forge?.name === "Azure DevOps" ? "Work items" : "Issues"))
        .child(countPill(this.shownIssues().length, t, this.shownIssues().length ? t.ansi2 : null))
        .child(div().flex_1())
        .child(this.loading
          ? h_flex().size(26).flex_none().items_center().justify_center().text_color(t.dim).child(svg(SPINNER).size(13).spin(900))
          : iconButton("gh-issues-refresh", `${ICONS}/refresh.svg`, "Actualiser", t, (cx) => { this.refresh(cx, { withGithub: true }); cx.notify(); })))
      .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).gap(5).items_center().text_size(11).text_color(t.dim)
          .when(Boolean(this.repo?.name), (el) => el.child(svg(BRANCH).size(11).flex_none()))
          .child(div().min_w(0).truncate().child(this.repoLabel() || "—")))
        .child(segmented("gh-issues-filter", options, this.onlyMine ? "mine" : "all", t, (_id, cx) => this.toggleOnlyMine(cx))));
  }

  currentSessionCard(pr, t) {
    return v_flex().id("gh-issues-current-pr").flex_none().p(10).gap(8).rounded(9).bg(t.surface).border_1().border_color(t.border)
      .child(groupLabel("PR de cette session", t))
      .child(this.pullRequestBlock(pr, t, "current"));
  }

  assigneeBadges(issue, t) {
    const assignees = issue.assignees ?? [];
    const isAssigning = this.assigning === issue.number;
    const canAssignSelf = Boolean(this.viewer) && !this.isAssignedToViewer(issue);
    const replaced = this.forge?.hasSingleAssignee ? assignees[0] : null;
    return h_flex().flex_none().items_center()
      .children(assignees.slice(0, 3).map((a, index) => (a.id === this.viewer?.id
        ? this.viewerBadge(issue, isAssigning, t)
        : this.badge(t.raised, t.muted, t).id(`assignee-${issue.number}-${a.id}`).tooltip(a.name).child(initialsOf(a.name)))
        .when(index > 0, (el) => el.ml(-4))))
      .when(assignees.length > 3, (el) => el.child(div().pl(3).text_size(10).text_color(t.dim).child(`+${assignees.length - 3}`)))
      .when(canAssignSelf, (el) => el.child(this.badge(t.background, t.dim, t).id(`assign-${issue.number}`)
        .when(assignees.length > 0, (el) => el.ml(3))
        .border_dashed().border_color(t.input).cursor_pointer().tooltip(replaced ? `M'assigner (remplace ${replaced.name})` : "M'assigner")
        .hover((s) => s.text_color(t.accent).border_color(t.accent))
        .on_click((_e, cx) => { cx.stop_propagation(); if (!isAssigning) this.toggleSelfAssigned(issue, cx); })
        .child(isAssigning ? "…" : "+")));
  }

  viewerBadge(issue, isAssigning, t) {
    return this.badge(t.accent, t.accent_foreground, t).id(`unassign-${issue.number}`).cursor_pointer().tooltip("Me retirer")
      .hover((s) => s.bg(t.ansi1).text_color("#ffffff"))
      .on_click((_e, cx) => { cx.stop_propagation(); if (!isAssigning) this.toggleSelfAssigned(issue, cx); })
      .child(isAssigning ? "…" : initialsOf(this.viewer.name));
  }

  badge(background, color, t) {
    return div().size(20).flex().flex_none().items_center().justify_center().rounded_full().text_size(8.5).font_semibold()
      .border_1().border_color(t.background).bg(background).text_color(color);
  }

  claudeButton(issue, session, t) {
    return h_flex().id(`claude-${issue.number}`).h(24).px(session ? 7 : 0).when(!session, (el) => el.w(24)).gap(5).flex().flex_none().items_center().justify_center().rounded(7)
      .when(Boolean(session), (el) => el.bg(withAlpha(CLAUDE_ORANGE, 0.12)).text_size(11).font_medium().text_color(CLAUDE_ORANGE))
      .cursor_pointer().hover((s) => s.bg(withAlpha(CLAUDE_ORANGE, session ? 0.22 : 0.14))).active((s) => s.bg(withAlpha(CLAUDE_ORANGE, 0.28)))
      .tooltip(session ? "Ouvrir la session" : "Lancer Claude")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (session) this.openSession(session);
        else this.launch(issue);
      })
      .child(svg(`${ICONS}/claude.svg`).size(13).flex_none().text_color(CLAUDE_ORANGE))
      .when(Boolean(session), (el) => el.child("Session"));
  }

  issueRow(issue, t) {
    const session = this.sessions.get(issue.number);
    const pr = session ? this.pullRequests.get(session.branch) : null;
    const summary = pr ? checksSummary(pr.checks) : "none";
    const age = ageOf(issue.updatedAt);
    return h_flex().id(`issue-${issue.number}`).flex_none().px(8).py(7).gap(10).items_center().rounded(8)
      .hover((s) => s.bg(t.hover))
      .child(svg(`${ICONS}/issue.svg`).size(14).flex_none().text_color(t.ansi2))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().w_full().truncate().text_size(12.5).font_medium().child(issue.title))
        .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
          .child(div().id(`issue-link-${issue.number}`).flex_none().cursor_pointer()
            .hover((s) => s.text_color(t.accent).underline()).tooltip(`Voir sur ${this.forge?.name ?? "GitHub"}`)
            .on_click((_e, cx) => { cx.stop_propagation(); openUrl(issue.url, cx); }).child(`#${issue.number}`))
          .when(Boolean(age), (el) => el.child(div().flex_none().child(`· ${age}`)))
          .when(Boolean(pr), (el) => {
            const look = pullRequestLook(pr, t);
            return el.child(h_flex().id(`issue-pr-${issue.number}`).h(16).px(5).gap(3).flex_none().items_center().rounded(4).bg(t.hover).cursor_pointer()
              .hover((s) => s.bg(t.selected)).tooltip(pr.title)
              .on_click((_e, cx) => { cx.stop_propagation(); openUrl(pr.url, cx); })
              .child(svg(look.icon).size(11).text_color(look.color))
              .child(div().text_color(t.muted).child(`#${pr.number}`))
              .when(summary !== "none", (el) => el.child(this.outcomeMark(summary, t, 10))));
          })))
      .child(this.assigneeBadges(issue, t))
      .child(this.claudeButton(issue, session, t));
  }

  outcomeMark(outcome, t, size = 12) {
    if (outcome === "pending") return h_flex().size(size).flex_none().items_center().justify_center().text_color(t.working).child(svg(SPINNER).size(size).spin(900));
    if (outcome === "success") return svg(`${ICONS}/circle-check.svg`).size(size).flex_none().text_color(t.ansi2);
    if (outcome === "failure") return svg(`${ICONS}/circle-x.svg`).size(size).flex_none().text_color(t.ansi1);
    return h_flex().size(size).flex_none().items_center().justify_center().child(div().size(Math.round(size / 2)).rounded_full().border_1().border_color(t.dim));
  }

  pullRequestBlock(pr, t, scope) {
    const steps = pr.checks;
    const look = pullRequestLook(pr, t);
    const stateLabel = pr.isDraft && pr.state === "OPEN" ? "brouillon" : PR_STATE_LABEL[pr.state] ?? pr.state.toLowerCase();
    const passed = steps.filter((step) => step.outcome === "success").length;
    return v_flex().gap(6)
      .child(h_flex().id(`pr-${scope}-${pr.number}`).gap(8).items_center().cursor_pointer().rounded(6)
        .hover((s) => s.text_color(t.accent))
        .on_click((_e, cx) => openUrl(pr.url, cx))
        .child(svg(look.icon).size(15).flex_none().text_color(look.color))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().child(pr.title))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${pr.number}`))
        .child(pill(stateLabel, look.color)))
      .when(!steps.length, (el) => el.child(div().text_size(11).text_color(t.dim).child("Aucun check")))
      .when(steps.length > 0, (el) => el.child(v_flex().gap(1).pt(2).border_t_1().border_color(t.border)
        .child(h_flex().h(22).gap(6).items_center().text_size(10.5).text_color(t.dim)
          .child(div().flex_1().child("Checks"))
          .child(div().child(`${passed}/${steps.length}`)))
        .children(steps.map((step, index) =>
          h_flex().id(`check-${scope}-${pr.number}-${index}`).h(24).px(4).gap(8).items_center().rounded(5).cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => openUrl(step.url, cx))
            .child(this.outcomeMark(step.outcome, t))
            .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(step.outcome === "failure" ? t.foreground : t.muted).child(step.name))))));
  }

  worktreesSection(t) {
    const finished = this.finishedWorktrees();
    const cleanable = this.cleanableWorktrees();
    const isCleaning = Boolean(this.cleaningPath);
    return v_flex().id("gh-issues-worktrees").flex_none().p(8).gap(4).rounded(9).bg(t.surface).border_1().border_color(t.border)
      .child(h_flex().pl(2).gap(6).items_center()
        .child(div().flex_1().child(groupLabel("Worktrees à nettoyer", t, { count: finished.length })))
        .when(cleanable.length > 1 && !isCleaning && !this.cleanupConfirming, (el) => el.child(
          button("worktrees-clean-all", `Nettoyer les ${cleanable.length}`, "plain", t,
            (cx) => { this.cleanupConfirming = cleanable.map((w) => w.path); cx.notify(); }))))
      .when(Boolean(this.cleanupConfirming), (el) => el.child(this.cleanupConfirmation(t)))
      .children(finished.map((worktree) => this.worktreeRow(worktree, t)))
      .when(Boolean(this.cleanupReport), (el) => el.child(div().px(4).pt(2).whitespace_normal().text_size(11).text_color(t.muted).child(this.cleanupReport)));
  }

  worktreeRow(worktree, t) {
    const pr = this.pullRequests.get(worktree.branch);
    const look = pullRequestLook(pr, t);
    const isDirty = this.uncommitted.has(worktree.path);
    const isCleaning = this.cleaningPath === worktree.path;
    const canOffer = !isDirty && !this.cleaningPath && !this.cleanupConfirming;
    return h_flex().id(`worktree-${worktree.path}`).min_h(32).px(4).gap(8).items_center().rounded(6)
      .child(svg(look.icon).size(13).flex_none().text_color(look.color))
      .child(div().id(`worktree-pr-${worktree.path}`).flex_none().text_size(11).text_color(look.color).cursor_pointer()
        .hover((s) => s.underline())
        .on_click((_e, cx) => openUrl(pr.url, cx)).child(`#${pr.number}`))
      .child(div().flex_1().min_w(0).truncate().text_size(12).child(worktree.branch))
      .when(worktree.isFolderMissing, (el) => el.child(pill("dossier absent", t.dim)))
      .when(isDirty, (el) => el.child(pill("non commité", t.ansi3)))
      .when(isCleaning, (el) => el.child(svg(SPINNER).size(12).flex_none().text_color(t.muted).spin(900)))
      .when(canOffer, (el) => el.child(button(`worktree-clean-${worktree.path}`, "Nettoyer", "plain", t,
        (cx) => { this.cleanupConfirming = [worktree.path]; cx.notify(); })));
  }

  cleanupConfirmation(t) {
    const worktrees = this.cleanableWorktrees().filter((w) => this.cleanupConfirming.includes(w.path));
    const closing = worktrees.flatMap((w) => spacesIn(w.path, this.repo?.on));
    const busyAgents = busyAgentCount(closing);
    const what = worktrees.length === 1 ? `le worktree et la branche ${worktrees[0].branch}` : `${worktrees.length} worktrees et leurs branches`;
    return v_flex().id("worktrees-clean-confirmation").p(10).gap(6).rounded(8).bg(withAlpha(t.ansi1, 0.06)).border_1().border_color(withAlpha(t.ansi1, 0.3)).text_size(12)
      .child(div().whitespace_normal().font_medium().child(`Supprimer ${what} ?`))
      .when(closing.length > 0, (el) => el.child(div().whitespace_normal().text_size(11).text_color(t.muted)
        .child(`Space${closing.length > 1 ? "s" : ""} fermé${closing.length > 1 ? "s" : ""} : ${closing.map((s) => s.name).join(", ")}`)))
      .when(busyAgents > 0, (el) => el.child(div().text_size(11).text_color(t.ansi1)
        .child(`${busyAgents} agent${busyAgents > 1 ? "s" : ""} en cours ${busyAgents > 1 ? "seront arrêtés" : "sera arrêté"}`)))
      .child(h_flex().pt(2).gap(6).justify_end()
        .child(button("worktrees-clean-cancel", "Annuler", "plain", t, (cx) => { this.cleanupConfirming = null; cx.notify(); }))
        .child(button("worktrees-clean-confirm", "Supprimer", "danger", t, (cx) => this.cleanUp(this.cleanupConfirming, cx))));
  }

  // Under `herdr-app check`: the loading rows, issues with a session, its PR and checks, the worktrees to
  // clean with a confirmation, an error and the empty list, one panel each.
  checkViews(t) {
    const sample = checkSample();
    const views = [];
    this.loading = true;
    views.push(this.panel(null, [], t));
    this.loading = false;
    Object.assign(this, sample.state);
    views.push(this.panel(sample.currentPr, this.issues, t));
    this.cleanupConfirming = [sample.state.linkedWorktrees[0].path];
    this.note = "Affectation impossible : réseau";
    views.push(this.panel(null, this.issues, t));
    this.error = "Pas un dépôt Git";
    views.push(this.panel(null, [], t));
    this.error = "";
    this.onlyMine = true;
    this.issues = [];
    views.push(this.panel(null, [], t));
    return v_flex().w(368).children(views.map((view) => div().h(560).flex_none().child(view)));
  }
}

const CLAUDE_ORANGE = "#d97757";

// "2 h", "3 j", "5 sem.": how long ago an issue last changed; null when the forge gives no date.
function ageOf(iso) {
  const at = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(at)) return null;
  const minutes = Math.max(0, (Date.now() - at) / 60000);
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h`;
  if (minutes < 60 * 24 * 14) return `${Math.round(minutes / 60 / 24)} j`;
  return `${Math.round(minutes / 60 / 24 / 7)} sem.`;
}

function checkSample() {
  const session = { path: "/repo-wt/issue-12", branch: "issue-12-login", isFolderMissing: false };
  const finished = { path: "/repo-wt/issue-7", branch: "issue-7-docs", isFolderMissing: false };
  const checks = [
    { name: "build", outcome: "success", url: "" },
    { name: "test (ubuntu)", outcome: "failure", url: "" },
    { name: "lint", outcome: "pending", url: "" },
    { name: "deploy", outcome: "skipped", url: "" },
  ];
  const currentPr = { number: 40, title: "Fix the login redirect", state: "OPEN", isDraft: false, url: "", checks };
  const viewer = { id: "u1", name: "Johan BONASSI" };
  return {
    currentPr,
    state: {
      repo: { main: "/repo", name: "repo", on: null },
      forge: { name: "GitHub", hasSingleAssignee: false },
      viewer,
      issues: [
        { number: 12, title: "Login redirects to a blank page", url: "", updatedAt: new Date(Date.now() - 3 * 3600000).toISOString(), assignees: [viewer, { id: "u2", name: "Marie Curie" }] },
        { number: 9, title: "A very long issue title that has to be truncated in a narrow panel", url: "", assignees: [] },
      ],
      sessions: new Map([[12, session]]),
      linkedWorktrees: [finished, session],
      pullRequests: new Map([[session.branch, currentPr], [finished.branch, { number: 31, title: "Docs", state: "MERGED", url: "", checks: [] }]]),
      uncommitted: new Set(),
      cleanupReport: "1 nettoyé",
    },
  };
}
