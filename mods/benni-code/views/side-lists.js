// Two tabs of the panel that are lists: what is linked to the thread, and the local servers of its folder.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { badge, button, emptyState, iconButton, scrollArea } from "../ui/controls.js";
import { icon, spinner } from "../ui/icons.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { openIssue } from "./issues-open.js";
import { STATE_MARKS } from "./pull-requests-model.js";
import { openPullRequest } from "./pull-requests-open.js";
import { markIcon } from "./pull-requests-parts.js";
import { withAddress } from "./side-lists-model.js";

const ADDRESSES_KEY = "side.addresses";

const title = (text, t) => div().px(10).pt(10).pb(4).flex_none().text_size(TEXT.small).font_medium().text_color(t.muted).child(text);
const line = (id, t, onPress) => h_flex().id(id).w_full().min_h(38).px(10).gap(10).flex_none().items_center().rounded(RADIUS.lg).text_size(TEXT.row).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => onPress(cx));

export class LinkedItems {
  constructor(screen) { this.screen = screen; }
  topics() { return []; }

  render(t) {
    const { summary, engine } = this.screen;
    if (!summary) return div();
    const { id, project, pullRequest, linkedPullRequests, issues } = summary;
    const unlink = (method, item) => (cx) => engine.act(cx, method, { id, project: item.project, number: item.number });
    const pulls = [...(pullRequest ? [{ ...pullRequest, project, isOfBranch: true }] : []), ...linkedPullRequests];
    if (pulls.length + issues.length === 0) return emptyState("linked-empty", "link", "Rien n'est lié à ce thread", "Sa pull request apparaît ici d'elle-même. Les autres se lient depuis la carte de détails.", t);
    const pullLine = (pull) => line(`linked-pull-${pull.project}-${pull.number}`, t, () => openPullRequest(pull)).child(markIcon(STATE_MARKS[pull.state], t, 15)).child(div().flex_none().text_color(t.faint).child(`#${pull.number}`)).child(div().flex_1().min_w(0).truncate().child(pull.title))
      .when(Boolean(pull.isOfBranch), (el) => el.child(badge("De la branche", t.info)))
      .when(!pull.isOfBranch, (el) => el.child(iconButton(`unlink-pull-${pull.project}-${pull.number}`, "x", "Délier", t, unlink("thread.unlinkPullRequest", pull), { size: 22, glyph: 12 })));
    const issueLine = (issue) => line(`linked-issue-${issue.project}-${issue.number}`, t, () => openIssue(issue)).child(icon(issue.state === "open" ? "circle-dot" : "circle-check", 15, issue.state === "open" ? t.success : t.question)).child(div().flex_none().text_color(t.faint).child(`#${issue.number}`)).child(div().flex_1().min_w(0).truncate().child(issue.title))
      .child(iconButton(`unlink-issue-${issue.project}-${issue.number}`, "x", "Délier", t, unlink("thread.unlinkIssue", issue), { size: 22, glyph: 12 }));
    return scrollArea("linked-items", v_flex().p(6).gap(1)
      .when(pulls.length > 0, (el) => el.child(title("Pull requests", t)).children(pulls.map(pullLine)))
      .when(issues.length > 0, (el) => el.child(title("Issues", t)).children(issues.map(issueLine))));
  }
}

/** Herdr has no web view: an address opens in the browser, and the last ones stay at hand. */
export class LocalServers {
  constructor(screen) { this.screen = screen; }

  get topic() { return `servers:${this.screen.folder}`; }
  topics() { return this.screen.folder ? [this.topic] : []; }
  get addresses() { return JSON.parse(localStorage.getItem(ADDRESSES_KEY) ?? "[]"); }

  open(url, cx) {
    localStorage.setItem(ADDRESSES_KEY, JSON.stringify(withAddress(this.addresses, url)));
    cx.open_url(url);
    cx.notify();
  }

  render(t) {
    const { engine, folder } = this.screen;
    if (!folder) return emptyState("servers-none", "globe", "Aucun dossier ouvert", "Ouvre un thread pour voir ses serveurs.", t);
    const servers = engine.topic(this.topic)?.servers ?? null;
    if (servers === null) return h_flex().p(16).gap(8).items_center().text_color(t.muted).child(spinner(14, t.muted)).child("Recherche des serveurs…");
    const recent = this.addresses.filter((url) => !servers.some((server) => server.url === url));
    if (servers.length + recent.length === 0) return emptyState("servers-empty", "globe", "Aucun serveur local", "Un programme qui écoute sur ce Mac depuis ce dossier apparaîtra ici.", t);
    return scrollArea("side-servers", v_flex().p(6).gap(1)
      .when(servers.length > 0, (el) => el.child(title("En marche", t)).children(servers.map((server) => line(`side-server-${server.port}`, t, (cx) => this.open(server.url, cx)).child(icon("server", 15, t.success)).child(div().flex_1().min_w(0).truncate().child(server.url)).child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(server.program))
        .child(iconButton(`side-stop-${server.port}`, "square", "Arrêter le serveur", t, (cx) => engine.act(cx, "machine.stopServer", { pid: server.pid, port: server.port }), { size: 22, glyph: 11 })))))
      .when(recent.length > 0, (el) => el.child(title("Adresses récentes", t)).children(recent.map((url, index) => line(`side-address-${index}`, t, (cx) => this.open(url, cx)).child(icon("history", 15, t.muted)).child(div().flex_1().min_w(0).truncate().child(url)).child(icon("external-link", 12, t.faint))))
        .child(h_flex().px(10).pt(6).child(button("side-addresses-clear", "Oublier ces adresses", "ghost", t, (cx) => { localStorage.removeItem(ADDRESSES_KEY); cx.notify(); }, { height: 24 })))));
  }
}
