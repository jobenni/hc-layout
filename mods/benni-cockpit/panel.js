import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme } from "herdr";

// The Cockpit column (layout block `cockpit`). For now only its card and header: the Agents section
// comes next. It never acts on mod commands: the worker does.
export class CockpitPanel {
  init(_cx) {}

  render() {
    const t = theme();
    return v_flex().id("cockpit").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(13).font_semibold().child("Cockpit")));
  }
}
