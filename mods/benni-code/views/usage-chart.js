// The usage page's pictures: columns by day and model, a bar split by kind, the year's activity.
// The chart and the calendar are retained views, so a pointer moving over the chart redraws nothing else.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { RADIUS, TEXT, isDark, tokens } from "../ui/tokens.js";
import { withAlpha } from "../ui/color.js";
import { OTHERS, amountText, calendarWeeks, counted, fullDayLabel, money, monthLabels, niceScale, percentText, tickText, tokensText } from "./usage-model.js";

// Eight hues in an order checked for color blindness on both backgrounds (dataviz skill, validate_palette.js).
const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const ACTIVITY_DARK = ["#0f4a96", "#2370cd", "#519ced", "#9dc8f7"];
const ACTIVITY_LIGHT = ["#b6d5f8", "#6aabf1", "#257de0", "#0f4a96"];

export const seriesColor = (slot, t) => (slot === null ? withAlpha(t.muted, 0.6) : (isDark() ? SERIES_DARK : SERIES_LIGHT)[slot]);
export const swatch = (slot, t) => div().size(8).flex_none().rounded(2).bg(seriesColor(slot, t));

const PLOT_HEIGHT = 220;
const PLOT_TOP = 8;
const AXIS_WIDTH = 52;
const BAR_MAX = 24;
const GAP = 2;
/** A thinner part is not drawn: it would be all gap. The tooltip and the table have it. */
const THINNEST = 1.5;
const TOOLTIP_WIDTH = 220;

/** Props: { columns, series, metric, names }. `names`: series id → what people read. */
export class UsageChart extends View {
  init(props) {
    this.given = props;
    this.hovered = null;
  }

  update(props) {
    this.given = props;
    this.hovered = null;
  }

  render() {
    const t = tokens();
    const { columns, metric } = this.given;
    const scale = niceScale(Math.max(0, ...columns.map((column) => column.total)));
    const room = PLOT_HEIGHT - PLOT_TOP;
    const heightOf = (value) => (value / scale.max) * room;
    const padding = columns.length > 60 ? 1 : columns.length > 14 ? 2 : 6;
    const plot = div().relative().flex_1().min_w(0).h(PLOT_HEIGHT)
      .children(scale.ticks.map((tick) => div().absolute().left(0).right(0).bottom(heightOf(tick)).h(1).bg(tick === 0 ? t.borderStrong : t.border)))
      .child(h_flex().absolute().inset_0().items_end().children(columns.map((column, index) => this.column(column, index, heightOf, padding, t))))
      .when(this.hovered !== null && Boolean(columns[this.hovered]), (el) => el.child(this.tooltip(columns[this.hovered], t)));
    const axis = div().relative().w(AXIS_WIDTH).h(PLOT_HEIGHT).flex_none()
      .children(scale.ticks.map((tick) => div().absolute().right(8).bottom(heightOf(tick) - 7).text_size(TEXT.tiny).text_color(t.faint).child(tickText(tick, metric))));
    const named = [0, Math.floor((columns.length - 1) / 2), columns.length - 1];
    return v_flex().w_full().gap(6)
      .child(h_flex().w_full().items_start().child(axis).child(plot))
      .child(h_flex().pl(AXIS_WIDTH).justify_between().text_size(TEXT.tiny).text_color(t.faint).children(named.map((index) => div().child(columns[index]?.label ?? ""))));
  }

  column({ parts, id }, index, heightOf, padding, t) {
    const lit = this.hovered === index;
    const drawn = parts.length === 1 ? parts : parts.filter((part) => heightOf(part.value) > GAP + THINNEST);
    return v_flex().id(`column-${id}`).flex_1().min_w(0).h_full().px(padding).items_center().justify_end()
      .when(lit, (el) => el.bg(t.hover))
      .on_hover((over, cx) => {
        if (!over && this.hovered !== index) return;
        this.hovered = over ? index : null;
        cx.notify();
      })
      .children([...drawn].reverse().map((part, place) => {
        const isLowest = place === drawn.length - 1;
        return div().w_full().max_w(BAR_MAX).flex_none().h(Math.max(1, heightOf(part.value) - (isLowest ? 0 : GAP))).when(!isLowest, (el) => el.mb(GAP)).bg(seriesColor(part.slot, t))
          .when(place === 0, (el) => el.rounded_t(padding === 1 ? 2 : 4));
      }));
  }

  tooltip({ title, parts, total, known }, t) {
    const { metric, names, columns } = this.given;
    const share = (this.hovered + 0.5) / columns.length;
    const line = (key, text, value) => h_flex().gap(8).items_center().when(key !== null, (el) => el.child(key)).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(text)).child(div().flex_none().font_medium().child(value));
    return div().absolute().top(4).w(TOOLTIP_WIDTH)
      .when(share <= 0.5, (el) => el.left(`${share * 100}%`).ml(14)).when(share > 0.5, (el) => el.right(`${(1 - share) * 100}%`).mr(14))
      .child(v_flex().p(10).gap(5).rounded(RADIUS.lg).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg().text_size(TEXT.note)
        .child(div().text_color(t.muted).child(title))
        .children([...parts].reverse().map((part) => line(div().w(10).h(3).flex_none().rounded_full().bg(seriesColor(part.slot, t)), names(part.id), amountText(part.value, metric))))
        .child(div().h(1).bg(t.border))
        .child(line(null, "Total", known ? amountText(total, metric) : "Prix inconnu")));
  }
}

/** « Coût par type »: one thin bar cut by part, and the figures under it. */
export function shareBar(id, title, parts, format, t) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total <= 0) return null;
  const hintOf = (part) => `${part.label} · ${format(part.value)} · ${percentText(part.value / total)}`;
  return v_flex().id(id).w_full().gap(10)
    .when(Boolean(title), (el) => el.child(div().font_medium().child(title)))
    .child(h_flex().w_full().h(8).gap(GAP).children(parts.map((part, index) => div().id(`${id}-${part.id}`).h_full().min_w(4).flex_basis(0).flex_grow((part.value / total) * 100).bg(seriesColor(part.slot, t))
      .when(index === 0, (el) => el.rounded_l_full()).when(index === parts.length - 1, (el) => el.rounded_r_full()).tooltip(hintOf(part)))))
    .child(h_flex().w_full().flex_wrap().gap_x(18).gap_y(6).text_size(TEXT.note).children(parts.map((part) => h_flex().gap(6).items_center()
      .child(swatch(part.slot, t)).child(div().text_color(t.muted).child(part.label)).child(div().font_medium().child(format(part.value))).child(div().text_color(t.faint).child(percentText(part.value / total))))));
}

const CELL = 11;
const CELL_GAP = 3;

/** Props: the UsageCalendar. */
export class ActivityCalendar extends View {
  init(props) { this.given = props; }
  update(props) { this.given = props; }

  render() {
    const t = tokens();
    const colors = [t.pressed, ...(isDark() ? ACTIVITY_DARK : ACTIVITY_LIGHT)];
    const weeks = calendarWeeks(this.given.days);
    const months = monthLabels(weeks);
    const hintOf = (day) => `${fullDayLabel(day.day)} · ${day.totalTokens === 0 ? "aucune activité" : `${tokensText(day.totalTokens)} jetons, ${counted(day.threads, "thread")}${day.costUsd === null ? "" : `, ${money(day.costUsd)}`}`}`;
    const cell = (color) => div().size(CELL).flex_none().rounded(2).bg(color);
    return v_flex().w_full().gap(8)
      .child(h_flex().id("activity").w_full().overflow_x_scroll().gap(CELL_GAP).items_start().children(weeks.map((week, index) => v_flex().flex_none().w(CELL).gap(CELL_GAP)
        .child(div().h(14).relative().when(months[index] !== null, (el) => el.child(div().absolute().left(0).top(0).whitespace_nowrap().text_size(TEXT.tiny).text_color(t.faint).child(months[index] ?? ""))))
        .children(week.map((day) => (day === null ? div().size(CELL).flex_none() : cell(colors[day.level]).id(`cell-${day.day}`).tooltip(hintOf(day))))))))
      .child(h_flex().gap(5).items_center().text_size(TEXT.small).text_color(t.faint).child("Moins").children(colors.map(cell)).child("Plus"));
  }
}

export const seriesName = (names) => (id) => (id === OTHERS ? "Autres modèles" : names(id));
