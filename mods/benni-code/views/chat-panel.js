// The right panel before any view is chosen: what it can show.

import { h_flex, v_flex } from "gpui-base";
import { emptyState, iconButton, label, row } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { TOPBAR_HEIGHT, tokens } from "../ui/tokens.js";
import { PANEL, PANEL_VIEWS, inLayout, toggleNode } from "./chat-panels.js";
import { showTab, tabStrip } from "./diff-tabs.js";

export class PanelScreen {
  init() {}

  render() {
    const t = tokens();
    const views = inLayout(PANEL_VIEWS);
    const list = views.length === 0
      ? emptyState("panel-empty", "panel-right", "Rien à afficher ici pour l'instant", "Les modifications, les fichiers et les terminaux s'ouvriront dans ce panneau.", t)
      : v_flex().flex_1().p(12).gap(2).children(views.map((view) => row(`open-${view.id}`, t, () => showTab(view.id)).child(icon(view.icon, 16, t.muted)).child(label(view.label))));
    return v_flex().size_full().bg(t.background).text_color(t.foreground).border_l_1().border_color(t.border)
      .child(h_flex().h(TOPBAR_HEIGHT).px(12).flex_none().items_center().gap(4).border_b_1().border_color(t.border)
        .child(tabStrip(null, t))
        .child(iconButton("close-panel", "x", "Fermer le panneau", t, () => toggleNode(PANEL))))
      .child(list);
  }
}
