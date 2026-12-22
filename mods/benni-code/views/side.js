// The « side » block of the panel: one tab of the thread shown (side-tabs-model.js) at a time. Each kind of tab has
// its content: { topics(), updated?(cx), forgeMoved?(cx), render(t, width), release?() }, kept while the thread is shown.

import { div } from "gpui-kit";
import { window as appWindow } from "herdr";
import { emptyState } from "../ui/controls.js";
import { tokens, zoomOf } from "../ui/tokens.js";
import { ThreadPanel, closeSideTab, expectedWidth, isPanelViewShown, panelFrame } from "./diff-tabs.js";
import { IssueDetail } from "./issues-detail.js";
import { issueRowOf, openIssuePage } from "./issues-open.js";
import { PullRequestDetail } from "./pull-requests-detail.js";
import { openPullRequestPage, pullRowOf } from "./pull-requests-open.js";
import { LinkedItems, LocalServers } from "./side-lists.js";
import { SIDE, SIDE_ASKED, openSide, sideTabs } from "./side-open.js";
import { forgeTab } from "./side-tabs-model.js";
import { SideThread } from "./side-thread.js";

const TICK_MS = 1000;
const FORGE = {
  pull: { Detail: PullRequestDetail, rowOf: pullRowOf, openPage: openPullRequestPage },
  issue: { Detail: IssueDetail, rowOf: issueRowOf, openPage: openIssuePage },
};

/** A pull request or an issue: the detail of its page, with this tab in the page's place. */
class ForgeItem {
  constructor(engine, tab, cx) {
    const { Detail, rowOf, openPage } = FORGE[tab.kind];
    this.tab = tab;
    this.rows = [];
    this.repositories = [];
    this.dialog = null;
    this.openInPage = () => openPage(tab);
    this.detail = new Detail(engine, this);
    this.detail.show(rowOf(tab), cx);
    cx.spawn(async (cx) => {
      this.repositories = (await engine.rpc("forge.repositories").catch(() => ({ repositories: [] }))).repositories;
      cx.notify();
    });
  }

  /** What the detail asks of its page: null closes it, a row opens another one. */
  select(row) {
    if (row === null) closeSideTab(this.tab.id);
    else openSide(forgeTab(this.tab.kind, row));
  }

  topics() { return ["forge"]; }
  forgeMoved(cx) { this.detail.changed(cx); }

  render(t, width) {
    return div().relative().flex_1().min_h(0).w_full().child(this.detail.render(t, width)).when(this.dialog !== null, (el) => el.child(this.dialog.render(t)));
  }
}

const CONTENTS = {
  pull: (screen, tab, cx) => new ForgeItem(screen.engine, tab, cx),
  issue: (screen, tab, cx) => new ForgeItem(screen.engine, tab, cx),
  thread: (screen, tab) => new SideThread(screen.engine, tab),
  linked: (screen) => new LinkedItems(screen),
  servers: (screen) => new LocalServers(screen),
};

export class SideScreen extends ThreadPanel {
  constructor(engine) {
    super(engine);
    /** Tab id → its content, once it was shown. */
    this.contents = new Map();
    this.width = expectedWidth();
    this.forgeRevision = null;
  }

  get tab() { const { tabs, active } = sideTabs(); return tabs.find(({ id }) => id === active) ?? null; }
  get content() { return this.contents.get(this.tab?.id) ?? null; }

  started(cx) {
    this.enter(cx);
    cx.timer.every(TICK_MS, (cx) => { if (this.content?.isLive && appWindow()?.visible !== false && isPanelViewShown(SIDE)) cx.notify(); });
  }

  extraTopics() { return this.content?.topics() ?? []; }
  folderChanged() {}
  threadChanged(cx) {
    this.releaseAll();
    this.enter(cx);
  }

  command(name, cx) {
    if (name !== SIDE_ASKED) return;
    this.enter(cx);
    this.followTopics(cx);
    cx.notify();
  }

  /** Makes the content of the tab shown, and lets go of those whose tab was closed. */
  enter(cx) {
    const { tabs } = sideTabs();
    for (const [id, content] of this.contents) if (!tabs.some((tab) => tab.id === id)) { content.release?.(); this.contents.delete(id); }
    const { tab } = this;
    if (tab !== null && !this.contents.has(tab.id)) this.contents.set(tab.id, CONTENTS[tab.kind](this, tab, cx));
  }

  updated(cx) {
    this.enter(cx);
    const revision = this.engine.state.topics.forge?.rev ?? null;
    if (revision !== this.forgeRevision) {
      const isFirst = this.forgeRevision === null;
      this.forgeRevision = revision;
      if (!isFirst && revision !== null) this.content?.forgeMoved?.(cx);
    }
    this.content?.updated?.(cx);
  }

  releaseAll() {
    for (const content of this.contents.values()) content.release?.();
    this.contents.clear();
  }
  closed() { this.releaseAll(); }

  render() {
    const t = tokens();
    const zoom = zoomOf();
    const { content } = this;
    return panelFrame(SIDE, t, [div().id("side-body").flex_1().min_h(0).w_full().flex().flex_col().on_size_change((size, cx) => { this.width = size.width / zoom; cx.notify(); })
      .child(content ? content.render(t, this.width) : emptyState("side-empty", "panel-right", "Rien d'ouvert à côté", "Le bouton « + » des onglets ouvre une discussion annexe, les éléments liés ou les serveurs.", t))], this.engine);
  }
}
