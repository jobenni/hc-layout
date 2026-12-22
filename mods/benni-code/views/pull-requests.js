// The pull requests of every project: what sets this page apart from the issues' one.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { button } from "../ui/controls.js";
import { diffStat } from "../ui/diff.js";
import { plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { TEXT } from "../ui/tokens.js";
import { PullRequestDetail } from "./pull-requests-detail.js";
import { confirmOn } from "./pull-requests-dialogs.js";
import { PULLS_VIEW, canClose, PULL_CHECKS, PULL_DRAFTS, PULL_INVOLVEMENTS, PULL_REVIEWS, PULL_SORTS, PULL_STATES, STATE_MARKS, mergedRows, pullGroups, pullsRequest, rowStatus } from "./pull-requests-model.js";
import { takeAskedPullRequest } from "./pull-requests-open.js";
import { ForgePage } from "./pull-requests-pages.js";
import { markIcon, markWord } from "./pull-requests-parts.js";

const PULLS_KIND = {
  id: "pull-requests",
  title: "Pull requests",
  icon: "git-pull-request",
  defaults: PULLS_VIEW,
  searchHint: "Rechercher une pull request",
  none: "Aucune pull request",
  sorts: PULL_SORTS,
  filterMenus: (page) => [
    page.choiceMenu("state", "État", "git-pull-request", PULL_STATES),
    page.choiceMenu("involvement", "Me concernant", "users", PULL_INVOLVEMENTS),
    page.personMenu("author", "Auteur", (row) => [row.author]),
    page.labelMenu(),
    page.choiceMenu("draft", "Brouillons", "git-pull-request-draft", PULL_DRAFTS),
    page.choiceMenu("review", "Relecture", "eye", PULL_REVIEWS),
    page.choiceMenu("checks", "Checks", "circle-check", PULL_CHECKS),
    page.projectMenu(),
  ],
  async read(engine, view, { limit, refresh }) {
    const { pullRequests, ...answer } = await engine.rpc("forge.pulls", { ...pullsRequest(view, limit), refresh });
    return { ...answer, rows: pullRequests };
  },
  /** Mine and those to review, which a busy repository's first page can leave out. */
  async readAside(engine, view, { limit, refresh }) {
    if (view.involvement !== "all") return [];
    const answers = await Promise.allSettled(["mine", "review"].map((involvement) => engine.rpc("forge.pulls", { ...pullsRequest({ ...view, involvement }, limit), refresh })));
    return mergedRows(...answers.map((answer) => answer.value?.pullRequests ?? []));
  },
  groups: pullGroups,
  matches: (row, words) => { const target = `#${row.number} ${row.title} ${row.repository} ${row.headBranch} ${row.author?.name ?? ""} ${row.author?.login ?? ""}`.toLowerCase(); return words.every((word) => target.includes(word)); },
  row(row, t) {
    const status = rowStatus(row);
    return {
      mark: markIcon(row.mergeable === "conflicts" && row.state === "open" ? { icon: "git-pull-request", tone: "error" } : STATE_MARKS[row.state], t, 15),
      number: `#${row.number}`,
      status: [
        ...(row.stack ? [h_flex().flex_none().gap(3).items_center().text_size(TEXT.note).text_color(t.muted).child(icon("layers", 12)).child(`${row.stack.position}/${row.stack.size}`)] : []),
        ...(row.added !== null ? [diffStat(row.added, row.removed, t)] : []),
      ],
      meta: [
        ...(status ? [div().flex_none().max_w(190).child(markWord(status, t))] : []),
        ...(row.comments ? [h_flex().flex_none().gap(3).items_center().child(icon("message-square", 12)).child(String(row.comments))] : []),
      ],
    };
  },
  detail: (engine, page) => new PullRequestDetail(engine, page),
  sweepActions(page, rows, t) {
    const open = rows.filter(canClose);
    return [button("chosen-close", open.length > 1 ? `Fermer les ${open.length} sans fusionner…` : "Fermer sans fusionner…", "danger", t, (cx) => closeEach(page, open, cx), { icon: "git-pull-request-closed", disabled: open.length === 0 })];
  },
  asked: takeAskedPullRequest,
};

/** One after the other: what the forge refuses stays chosen, with its reason. */
function closeEach(page, rows, cx) {
  confirmOn(page, cx, {
    title: `Fermer ${plural(rows.length, "pull request")} sans fusionner ?`, description: rows.map(({ number, title }) => `#${number} ${title}`).join(" · "), verb: "Fermer", danger: true,
    confirm: async (cx) => {
      const refused = [];
      for (const row of rows) await page.engine.rpc("forge.pull.act", { project: row.project, number: row.number, action: "close" }).catch((error) => refused.push({ row, reason: error.message }));
      page.chosen = refused.map(({ row }) => row);
      page.read(cx, { refresh: true });
      if (refused.length > 0) throw new Error(refused.map(({ row, reason }) => `#${row.number} : ${reason}`).join("\n"));
    },
  });
}

export class PullRequestsScreen extends ForgePage {
  constructor(engine) {
    super(engine, PULLS_KIND);
  }
}
