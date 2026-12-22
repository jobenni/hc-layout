// Usage: tokens and their price at API rates by day and model, and what is left of each login's limits.
// The figures come from usage.summary and usage.calendar; the topic « usage » says when to ask again.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { notify } from "herdr";
import { openThread } from "../client-navigation.js";
import { button, iconButton, notice, progressLine, scrollArea, segmented, skeletonLine } from "../ui/controls.js";
import { modelName } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";
import { shownPage } from "./chat-panels.js";
import { ActivityCalendar, UsageChart, seriesColor, seriesName, shareBar, swatch } from "./usage-chart.js";
import { limitsList } from "./usage-limits.js";
import { BREAKDOWNS, METRICS, OTHERS, PERIODS, amountText, counted, dayBeside, dayLabel, fullDayLabel, groupedByFamily, kindParts, money, localDay, parsedPrice, percentText, readingPercent, seriesOf, tokensText, usageColumns, valueOf, withNewModels } from "./usage-model.js";
import { centered, heading, note, pageColumn, pageFrame, selectMenu, textBox } from "./settings-page.js";

const VIEW_KEY = "usage.view";
const SLOTS_KEY = "usage.colors";
const NARROW = 860;
const READING_CHECK_MS = 3000;
const CLOCK_MS = 60 * 1000;
const PARTIAL_OPACITY = 0.55;
const ROWS_FOLDED = 12;
const THREADS_MAX = 50;
const EVERY = "every";

const kept = (key, otherwise) => ({ ...otherwise, ...JSON.parse(localStorage.getItem(key) ?? "{}") });

export class UsageScreen {
  constructor(engine) {
    this.engine = engine;
    this.view = kept(VIEW_KEY, { metric: "cost", days: 30, breakdown: "models", showUsed: false, account: null, model: null, byFamily: false });
    /** The single day shown when the period is one day; null for today. */
    this.day = null;
    this.openMenu = null;
    /** The threads that used most over the window. */
    this.threads = [];
    /** The price being written: { model, input, output }, two fields. */
    this.pricing = null;
    this.slots = this.keptColors();
    this.summary = null;
    this.calendar = null;
    this.problem = null;
    this.asking = false;
    this.round = 0;
    this.width = 1100;
    this.openRow = null;
    this.allRows = false;
    this.shownEmails = new Set();
  }

  init(cx) {
    this.engine.follow(cx, () => ["shell", "usage"], (cx) => {
      const revision = this.engine.state.topics.usage?.rev;
      if (revision === this.revision) return;
      this.revision = revision;
      this.load(cx);
    });
    cx.timer.every(READING_CHECK_MS, (cx) => { if (this.summary?.reading && shownPage() === "usage" && !this.asking) this.load(cx); });
    cx.timer.every(CLOCK_MS, (cx) => { if (this.view.metric === "limits" && shownPage() === "usage") cx.notify(); });
  }

  /** « usage-tokens », « usage-90 »: for keys and the palette. */
  command(name, cx) {
    const wanted = name.replace(/^usage-/, "");
    if (METRICS.some(({ id }) => id === wanted)) this.change({ metric: wanted }, cx);
    else if (PERIODS.some(({ id }) => String(id) === wanted)) this.change({ days: Number(wanted) }, cx);
  }

  change(change, cx) {
    const asked = ({ days, account, model }) => JSON.stringify([days, account, model]);
    const before = asked(this.view);
    this.view = { ...this.view, ...change };
    localStorage.setItem(VIEW_KEY, JSON.stringify(this.view));
    this.openRow = null;
    this.pricing = null;
    this.allRows = false;
    this.draw(cx);
    if (asked(this.view) !== before) this.load(cx);
    cx.notify();
  }

  /** The figures shown stay, dimmed, until the new ones are there. */
  load(cx, refresh = false) {
    const round = ++this.round;
    this.asking = true;
    cx.spawn(async (cx) => {
      try {
        const { days, account, model } = this.view;
        const filter = { ...(account ? { account } : {}), ...(model ? { model } : {}) };
        const span = { days, ...(days === 1 && this.day ? { day: this.day } : {}), ...filter };
        const [summary, calendar, { threads }] = await Promise.all([this.engine.rpc("usage.summary", { ...span, refresh }), this.engine.rpc("usage.calendar", { days: 365, ...filter }), this.engine.rpc("usage.threads", { ...span, limit: THREADS_MAX })]);
        if (round !== this.round) return;
        Object.assign(this, { figures: summary, calendar, threads, problem: null });
        this.arrange();
        if (!model) this.modelsKnown = summary.models.map((one) => one.model);
        this.keepColors();
        this.draw(cx);
      } catch (error) {
        if (round !== this.round) return;
        this.problem = error.message;
      }
      this.asking = false;
      cx.notify();
    });
  }

  /** The figures as the person wants them: by model, or its versions together. */
  arrange() { this.summary = this.view.byFamily ? groupedByFamily(this.figures) : this.figures; }

  flipFamilies(cx) {
    this.view = { ...this.view, byFamily: !this.view.byFamily };
    localStorage.setItem(VIEW_KEY, JSON.stringify(this.view));
    this.openRow = null;
    this.pricing = null;
    this.slots = this.keptColors();
    this.arrange();
    this.keepColors();
    this.draw(cx);
    cx.notify();
  }

  get colorsKey() { return this.view.byFamily ? `${SLOTS_KEY}.families` : SLOTS_KEY; }
  keptColors() { return JSON.parse(localStorage.getItem(this.colorsKey) ?? "[]"); }

  refreshLimits(cx) {
    this.isRefreshing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await this.engine.rpc("account.refresh").catch((error) => notify({ title: "Les limites n'ont pas été relues", body: error.message, level: "error" }));
      this.isRefreshing = false;
      cx.notify();
    });
  }

  keepColors() {
    this.slots = withNewModels(this.slots, this.summary.models.map(({ model }) => model));
    localStorage.setItem(this.colorsKey, JSON.stringify(this.slots));
  }

  /** The chart and the calendar, worked out when figures or choices change, never in render. */
  draw(cx) {
    if (!this.summary || this.view.metric === "limits") return;
    const { metric } = this.view;
    this.series = seriesOf(this.summary, metric, this.slots);
    const models = this.engine.shell?.models ?? [];
    const names = seriesName((id) => modelName(id, models));
    const chart = { columns: usageColumns(this.summary, metric, this.series), series: this.series, metric, names };
    if (this.chart) this.chart.set_props(chart);
    else this.chart = cx.new(UsageChart, chart);
    if (this.activity) this.activity.set_props(this.calendar);
    else this.activity = cx.new(ActivityCalendar, this.calendar);
  }

  get isPartial() { return Boolean(this.summary?.reading); }
  get isStale() { return this.asking && this.summary !== null && this.summary.days.length !== this.view.days; }
  dimmed(element) { return element.when(this.isPartial || this.isStale, (el) => el.opacity(PARTIAL_OPACITY)); }
  nameOf(model) { return modelName(model, this.engine.shell?.models ?? []); }

  render() {
    const t = tokens();
    const { metric, days } = this.view;
    const onLimits = metric === "limits";
    const controls = [
      ...(onLimits ? [button("limits-refresh", this.isRefreshing ? "Lecture…" : "Relire", "outline", t, (cx) => this.refreshLimits(cx), { icon: "refresh-cw", disabled: this.isRefreshing === true }), segmented("limit-side", [{ id: false, label: "Restant" }, { id: true, label: "Consommé" }], this.view.showUsed, t, (showUsed, cx) => this.change({ showUsed }, cx))]
        : [...this.filters(t), segmented("period", PERIODS, days, t, (id, cx) => this.change({ days: id }, cx))]),
      segmented("metric", METRICS, metric, t, (id, cx) => this.change({ metric: id }, cx)),
      ...(onLimits ? [] : [this.asking ? h_flex().size(28).flex_none().items_center().justify_center().child(spinner(15, t.muted)) : iconButton("refresh", "refresh-cw", "Relire les transcriptions", t, (cx) => { this.load(cx, true); cx.notify(); })]),
    ];
    const body = scrollArea("usage-body", v_flex().child(centered(this.body(t).id("usage-column").on_size_change((size, cx) => {
      if ((size.width < NARROW) !== (this.width < NARROW)) cx.notify();
      this.width = size.width;
    }))));
    return pageFrame("usage", "Usage", t, { controls, body });
  }

  /** One login, one model, and the day when the period is a single one. */
  filters(t) {
    const { account, model, days } = this.view;
    const accounts = this.engine.shell?.accounts ?? [];
    const models = [...new Set([...(this.modelsKnown ?? []), ...(model ? [model] : [])])];
    const today = localDay(new Date());
    const day = this.day ?? today;
    const goTo = (by) => (cx) => { const next = dayBeside(day, by); this.day = next >= today ? null : next; this.load(cx); cx.notify(); };
    const menu = (id, everything, options, value, key) => selectMenu(this, id, [{ id: EVERY, label: everything }, ...options], value ?? EVERY, t, (picked, cx) => this.change({ [key]: picked === EVERY ? null : picked }, cx), { width: 150 });
    return [
      ...(days === 1 ? [h_flex().flex_none().gap(2).items_center().text_size(TEXT.note)
        .child(iconButton("day-before", "chevron-left", "La veille", t, goTo(-1), { size: 24 })).child(div().w(74).text_center().child(day === today ? "Aujourd'hui" : fullDayLabel(day)))
        .child(iconButton("day-after", "chevron-right", "Le lendemain", t, goTo(1), { size: 24, disabled: day === today }))] : []),
      ...(accounts.length > 1 ? [menu("usage-account", "Tous les comptes", accounts.map((one) => ({ id: one.configDir, label: one.name })), account, "account")] : []),
      ...(models.length > 1 || model ? [menu("usage-model", "Tous les modèles", models.map((id) => ({ id, label: this.nameOf(id) })), model, "model")] : []),
    ];
  }

  body(t) {
    const column = pageColumn();
    if (this.engine.problem !== null) column.child(notice("engine-problem", this.engine.problem, "warning", t));
    if (this.view.metric === "limits") return column.child(limitsList(this.engine.shell?.accounts ?? [], { showUsed: this.view.showUsed, now: Date.now(), shownEmails: this.shownEmails }, t));
    if (this.problem !== null) column.child(notice("usage-problem", this.problem, "error", t));
    if (!this.summary) return this.problem === null ? column.child(this.skeleton(t)) : column;
    return column
      .children(this.warnings(t))
      .child(this.overview(t))
      .child(this.dimmed(this.totals(t)))
      .child(this.dimmed(this.split(t)))
      .child(this.calendarSection(t))
      .child(this.breakdown(t));
  }

  skeleton(t) {
    return v_flex().gap(24).child(h_flex().gap(40).items_start()
      .child(v_flex().w(240).flex_none().gap(12).child(skeletonLine(140, t, 34)).child(skeletonLine(180, t)).child(skeletonLine(220, t)).child(skeletonLine(200, t)))
      .child(div().flex_1().h(230).rounded(RADIUS.lg).bg(t.accent)))
      .child(note("Lecture des transcriptions de Claude…", t));
  }

  warnings(t) {
    const { reading, prices, totals } = this.summary;
    const warnings = [];
    if (reading) {
      const percent = readingPercent(reading);
      warnings.push(v_flex().id("reading").w_full().px(14).py(10).gap(8).rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card)
        .child(h_flex().gap(8).items_center().child(spinner(14, t.info)).child(div().flex_1().min_w(0).text_size(TEXT.row).child("Lecture des transcriptions en cours : ces chiffres sont partiels.")).child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(`${percent} %`)))
        .child(h_flex().child(progressLine(percent, t, { tint: t.info }))));
    }
    if (prices.problem) warnings.push(notice("prices-problem", prices.problem, "warning", t));
    if (this.view.metric === "cost" && totals.unpricedTokens > 0) {
      warnings.push(notice("unpriced", totals.costUsd === null
        ? `Aucun prix connu pour l'instant : ${tokensText(totals.unpricedTokens)} jetons sans estimation.`
        : `L'estimation laisse de côté ${tokensText(totals.unpricedTokens)} jetons (${counted(totals.unpricedMessages, "message")}) de modèles sans prix connu.`, "info", t));
    }
    return warnings;
  }

  overview(t) {
    const { totals, since, until: last } = this.summary;
    const { metric } = this.view;
    const amount = valueOf(totals, metric);
    const names = seriesName((id) => this.nameOf(id));
    const whole = this.series.length === 0 ? 0 : amount ?? 0;
    const byId = new Map(this.summary.models.map((model) => [model.model, valueOf(model, metric) ?? 0]));
    const named = this.series.filter(({ id }) => id !== OTHERS);
    const others = whole - named.reduce((sum, { id }) => sum + byId.get(id), 0);
    const legend = [...named.map(({ id, slot }) => ({ id, slot, value: byId.get(id) })).sort((a, b) => b.value - a.value), ...(named.length < this.series.length ? [{ id: OTHERS, slot: null, value: others }] : [])];
    const figures = v_flex().gap(20).when(this.width >= NARROW, (el) => el.w(250).flex_none())
      .child(this.dimmed(v_flex().gap(4)
        .child(div().text_size(40).line_height("46px").font_semibold().child(amount === null ? "Coût inconnu" : metric === "cost" ? money(amount) : tokensText(amount)))
        .child(note(metric === "cost" ? "Estimation au tarif de l'API, pas une facture" : "Jetons traités, cache compris", t))
        .child(note(`${counted(totals.threads, "thread")} · ${counted(totals.messages, "message")}`, t))))
      .child(this.dimmed(v_flex().gap(10).children(legend.map(({ id, slot, value }) => h_flex().gap(8).items_center().text_size(TEXT.row)
        .child(swatch(slot, t)).child(div().flex_1().min_w(0).truncate().child(names(id)))
        .child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(percentText(value / whole)))
        .child(div().w(72).flex_none().text_right().font_medium().child(amountText(value, metric)))))));
    const chart = v_flex().flex_1().min_w(0).gap(12)
      .child(h_flex().gap(8).items_center().justify_between().child(heading(`${metric === "cost" ? "Coût estimé" : "Jetons"} par ${this.summary.hours ? "heure" : "jour"}`, t)).child(div().text_size(TEXT.note).text_color(t.faint).child(since === last ? fullDayLabel(since) : `${dayLabel(since)} au ${dayLabel(last)}`)))
      .child(this.dimmed(div().w_full().child(this.chart)));
    return (this.width >= NARROW ? h_flex().items_start() : v_flex()).w_full().gap(32).child(figures).child(chart);
  }

  totals(t) {
    const { totals } = this.summary;
    const { tokens: counts } = totals;
    const facts = [
      ["Jetons traités", tokensText(totals.totalTokens)], ["Cache relu", tokensText(counts.cacheRead)], ["Cache écrit", tokensText(counts.cacheWrite)],
      ["Entrée hors cache", tokensText(counts.input)], ["Sortie", tokensText(counts.output), `dont ${tokensText(counts.thinking)} de réflexion`],
      ["Économies du cache", totals.costUsd === null ? "Inconnues" : money(totals.cacheSavingsUsd), "face au prix d'entrée plein"],
    ];
    return v_flex().w_full().gap(12).child(heading("Totaux", t))
      .child(h_flex().w_full().flex_wrap().gap_y(16).items_start().children(facts.map(([label, value, detail]) => v_flex().w(this.width >= NARROW ? "16.6%" : "33.3%").pr(8).gap(2)
        .child(div().text_size(TEXT.note).text_color(t.muted).child(label)).child(div().text_size(16).font_medium().child(value))
        .when(Boolean(detail), (el) => el.child(div().text_size(TEXT.small).text_color(t.faint).truncate().child(detail ?? ""))))));
  }

  split(t) {
    const { metric } = this.view;
    const bar = shareBar("kinds", metric === "cost" ? "Coût par type" : "Jetons par type", kindParts(this.summary.totals, metric), (value) => amountText(value, metric), t);
    return div().w_full().when(bar !== null, (el) => el.child(bar));
  }

  calendarSection(t) {
    const { activeDays, currentStreak, longestStreak, reading } = this.calendar;
    return v_flex().w_full().gap(12)
      .child(h_flex().gap(12).items_center().justify_between().child(heading("Activité sur un an", t))
        .child(div().text_size(TEXT.note).text_color(t.muted).child(`${counted(activeDays, "jour actif", "jours actifs")} · série en cours ${counted(currentStreak, "jour")} · record ${counted(longestStreak, "jour")}`)))
      .child(div().w_full().when(Boolean(reading), (el) => el.opacity(PARTIAL_OPACITY)).child(this.activity));
  }

  breakdown(t) {
    const { breakdown } = this.view;
    const rows = this.rows();
    const shown = this.allRows ? rows : rows.slice(0, ROWS_FOLDED);
    const column = (width, text) => div().w(width).flex_none().text_right().child(text);
    const wide = this.width >= NARROW;
    const line = () => h_flex().w_full().px(8).gap(16).items_center();
    const header = line().h(32).border_b_1().border_color(t.border).text_size(TEXT.note).text_color(t.muted)
      .child(div().w(20).flex_none().child("#")).child(div().flex_1().min_w(0).child(BREAKDOWNS.find(({ id }) => id === breakdown).label))
      .when(wide, (el) => el.child(column(76, "Entrée")).child(column(76, "Cache")).child(column(76, "Sortie")))
      .child(column(92, "Coût estimé")).child(column(56, "Part")).child(column(76, "Jetons"));
    const peak = Math.max(0, ...rows.map((row) => row.value ?? 0));
    return v_flex().w_full()
      .child(h_flex().pb(10).items_center().justify_between().child(heading("Répartition", t)).child(h_flex().gap(8).items_center()
        .when(breakdown === "models", (el) => el.child(button("usage-families", this.view.byFamily ? "Séparer les versions" : "Regrouper les versions", "ghost", t, (cx) => this.flipFamilies(cx), { icon: "layers", height: 24, hint: "Toutes les versions d'Opus ensemble, celles de Sonnet ensemble…" })))
        .child(segmented("breakdown", BREAKDOWNS, breakdown, t, (id, cx) => this.change({ breakdown: id }, cx)))))
      .child(header)
      .when(rows.length === 0, (el) => el.child(div().py(24).text_center().text_size(TEXT.row).text_color(t.muted).child("Aucune activité sur cette période.")))
      .child(this.dimmed(v_flex().w_full().children(shown.map((row, index) => {
        const { totals, value } = row;
        const open = this.openRow === row.id;
        const figures = line().id(`usage-row-${row.id}`).min_h(44).py(6).text_size(TEXT.row).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_event, cx) => { this.openRow = open ? null : row.id; cx.notify(); })
          .child(div().w(20).flex_none().text_size(TEXT.note).child(String(index + 1)))
          .child(v_flex().flex_1().min_w(0).gap(5)
            .child(h_flex().gap(6).items_center().text_color(t.foreground).child(div().min_w(0).truncate().child(row.name)).child(icon(open ? "chevron-down" : "chevron-right", 12, t.faint)))
            .when(value > 0, (el) => el.child(div().w_full().max_w(190).h(3).child(div().h(3).min_w(4).w(`${(value / peak) * 100}%`).rounded_full().bg(seriesColor(row.slot, t))))))
          .when(wide, (el) => el.child(column(76, tokensText(totals.tokens.input))).child(column(76, tokensText(totals.tokens.cacheRead + totals.tokens.cacheWrite))).child(column(76, tokensText(totals.tokens.output))))
          .child(column(92, totals.costUsd === null ? (totals.totalTokens > 0 ? "Prix inconnu" : "0 $") : money(totals.costUsd)).when(totals.costUsd !== null, (el) => el.text_color(t.foreground)))
          .child(column(56, row.share === null ? "" : percentText(row.share))).child(column(76, tokensText(totals.totalTokens)));
        return v_flex().w_full().border_b_1().border_color(t.borderSoft).child(figures).when(open, (el) => el.child(this.rowDetail(row, t)));
      }))))
      .when(rows.length > shown.length, (el) => el.child(h_flex().id("all-rows").h(36).px(8).items_center().text_size(TEXT.note).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_event, cx) => { this.allRows = true; cx.notify(); }).child(`Afficher ${rows.length - shown.length} de plus`)));
  }

  /** The table's lines, the biggest first, days from the latest. */
  rows() {
    const { metric, breakdown } = this.view;
    const { summary } = this;
    const whole = valueOf(summary.totals, metric) ?? 0;
    const facts = {
      models: () => summary.models.map((totals) => ({ id: totals.model, name: this.nameOf(totals.model), slot: this.slots.includes(totals.model) ? this.slots.indexOf(totals.model) : null, totals })),
      projects: () => summary.projects.map((totals) => ({ id: totals.project, name: totals.name, slot: 0, totals })),
      accounts: () => summary.accounts.map((totals) => ({ id: totals.configDir, name: this.engine.shell?.accounts.find((one) => one.configDir === totals.configDir)?.name ?? totals.name, slot: 0, totals })),
      threads: () => this.threads.map((totals) => ({ id: totals.thread, name: totals.title ?? "Thread sans titre", slot: 0, totals })),
      days: () => summary.days.filter((day) => day.messages > 0).map((totals) => ({ id: totals.day, name: fullDayLabel(totals.day), slot: 0, totals })).reverse(),
    }[breakdown]().map((row) => { const value = valueOf(row.totals, metric); return { ...row, value, share: value === null || whole === 0 ? null : value / whole }; });
    return breakdown === "days" ? facts : facts.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  }

  rowDetail({ id, totals }, t) {
    const { metric } = this.view;
    const parts = kindParts(totals, metric);
    const facts = [counted(totals.messages, "message"), ...(totals.threads === null ? [] : [counted(totals.threads, "thread")]), `${tokensText(totals.tokens.thinking)} jetons de réflexion`,
      ...(totals.costUsd === null ? [] : [`${money(totals.cacheSavingsUsd)} économisés par le cache`]),
      ...(totals.unpricedTokens > 0 ? [`${tokensText(totals.unpricedTokens)} jetons sans prix connu`] : [])];
    const bar = shareBar(`kinds-${id}`, "", parts, (value) => amountText(value, metric), t);
    const { breakdown } = this.view;
    const isKnownThread = breakdown === "threads" && this.engine.shell?.threads.some((thread) => thread.id === id);
    return v_flex().w_full().pl(44).pr(8).pt(4).pb(16).gap(12).when(bar !== null, (el) => el.child(bar)).child(note(facts.join(" · "), t))
      .when(isKnownThread, (el) => el.child(h_flex().child(button("usage-open-thread", "Ouvrir le thread", "outline", t, () => openThread(id), { height: 24, icon: "message-square" }))))
      .when(breakdown === "models" && !this.view.byFamily, (el) => el.child(this.price(id, t)));
  }

  /** The person's own price for a model, which counts every past figure again. */
  price(model, t) {
    const own = this.summary.prices.overrides.find((one) => one.model === model) ?? null;
    if (this.pricing?.model !== model) {
      return h_flex().gap(8).items_center()
        .when(own !== null, (el) => el.child(note(`Ton prix : ${money(own?.input ?? 0)} en entrée, ${money(own?.output ?? 0)} en sortie, par million de jetons.`, t)))
        .child(button("price-edit", own ? "Changer" : "Donner mon prix", "ghost", t, (cx) => this.askPrice(model, own, cx), { height: 24, icon: "pencil" }))
        .when(own !== null, (el) => el.child(button("price-reset", "Revenir au prix publié", "ghost", t, (cx) => this.setPrice(model, null, cx), { height: 24 })));
    }
    const { input, output } = this.pricing;
    const prices = { input: parsedPrice(input.value()), output: parsedPrice(output.value()) };
    return h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted)
      .child("Entrée").child(textBox(input, t, { width: 76, height: 28 })).child("Sortie").child(textBox(output, t, { width: 76, height: 28 })).child("$ par million de jetons")
      .child(button("price-save", "Enregistrer", "primary", t, (cx) => this.setPrice(model, prices, cx), { height: 24, disabled: prices.input === null || prices.output === null }))
      .child(button("price-cancel", "Annuler", "ghost", t, (cx) => { this.pricing = null; cx.notify(); }, { height: 24 }));
  }

  askPrice(model, own, cx) {
    const field = (value, placeholder) => {
      const state = InputState.new({ value: value === undefined ? "" : String(value).replace(".", ","), placeholder });
      state.on("change", (_event, cx) => cx.notify());
      return state;
    };
    this.pricing = { model, input: field(own?.input, "5"), output: field(own?.output, "25") };
    cx.notify();
  }

  setPrice(model, price, cx) {
    this.pricing = null;
    this.engine.act(cx, "usage.setPrice", { model, price }, (_result, cx) => this.load(cx));
  }
}
