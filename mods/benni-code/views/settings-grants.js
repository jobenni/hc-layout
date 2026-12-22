// What « Toujours autoriser » granted for good in a project: Claude's own permission rules, each to take back.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { iconButton, label } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { TEXT, monoFont } from "../ui/tokens.js";
import { settingsGroup } from "./settings-page.js";

const WHO = { local: "Pour toi, ici", project: "Partagée par le dépôt", user: "Dans tous tes projets" };

export class ProjectGrants {
  constructor(engine) {
    this.engine = engine;
    /** { project, approvals } once read. */
    this.read = null;
  }

  load(project, cx) {
    this.engine.act(cx, "approval.list", { project }, ({ approvals }) => { this.read = { project, approvals }; });
  }

  render(project, t) {
    const approvals = this.read?.project === project ? this.read.approvals : [];
    if (approvals.length === 0) return null;
    const revoke = (id) => (cx) => this.engine.act(cx, "approval.revoke", { project, id }, (_done, cx) => this.load(project, cx));
    return settingsGroup("project-grants", "Autorisations mémorisées", t, { description: "Ce que Claude fait dans ce projet sans demander. Une session ouverte garde les siennes jusqu'à son redémarrage.",
      rows: approvals.map(({ id, rule, scope }, index) => h_flex().id(`grant-${index}`).w_full().min_h(40).px(16).py(6).gap(12).items_center().child(icon("shield-check", 14, t.muted)).child(label(rule).font_family(monoFont()).text_size(TEXT.note))
        .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(WHO[scope])).child(iconButton(`revoke-${index}`, "trash-2", "Retirer cette autorisation", t, revoke(id), { size: 24 }))) });
  }
}
