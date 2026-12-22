// The « Limites » side of the usage page: one card per Claude login, its windows, their pace and their reset.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

import { badge, emptyState } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { ago, clock, tildePath, until } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { note } from "./settings-page.js";
import { usageTone } from "./details-model.js";
import { distinctLogins, limitState, maskedEmail } from "./usage-model.js";
import { execHome } from "../client.js";

const PACES = {
  fast: { label: "Plus vite que le temps", icon: "trending-up", tone: "warning" },
  even: { label: "Au rythme du temps", icon: "check", tone: "success" },
  slow: { label: "De la marge", icon: "check-check", tone: "success" },
};

/** An address hidden until pressed. `shown` is the set of those revealed. */
export function emailLine(email, shown, t) {
  const open = shown.has(email);
  return h_flex().id(`email-${email}`).gap(6).items_center().text_size(TEXT.note).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(open ? "Masquer l'adresse" : "Afficher l'adresse")
    .on_click((_event, cx) => { if (!shown.delete(email)) shown.add(email); cx.notify(); })
    .child(open ? email : maskedEmail(email)).child(icon(open ? "eye-off" : "eye", 12));
}

function limitRow(limit, { showUsed, now }, t) {
  const { over, elapsed, pace } = limitState(limit, now);
  const used = Math.round(limit.usedPercent);
  const shown = showUsed ? used : 100 - used;
  const tone = usageTone(limit.usedPercent);
  const tint = tone ? t[tone] : t.primary;
  const tick = elapsed === null ? null : showUsed ? elapsed : 100 - elapsed;
  const reset = limit.resetsAt === null ? "Pas d'heure de remise à zéro" : `Remise à zéro dans ${until(limit.resetsAt, now)} · ${clock(limit.resetsAt, now)}`;
  return h_flex().id(`limit-${limit.id}`).w_full().px(16).py(14).gap(24).items_center().border_t_1().border_color(t.borderSoft)
    .child(v_flex().w(168).flex_none().gap(2)
      .child(div().text_size(TEXT.row).text_color(t.muted).child(limit.label))
      .child(h_flex().gap(6).items_end().when(over, (el) => el.opacity(0.4))
        .child(div().text_size(28).font_semibold().line_height("32px").child(`${shown} %`))
        .child(div().pb(4).text_size(TEXT.note).text_color(t.muted).child(showUsed ? "utilisés" : "restants"))))
    .child(v_flex().flex_1().min_w(0).gap(8)
      .child(div().relative().w_full().h(16).rounded(RADIUS.md).bg(withAlpha(tint, 0.14)).when(over, (el) => el.opacity(0.4))
        .when(shown > 0, (el) => el.child(div().absolute().left(0).top(0).bottom(0).min_w(4).w(`${Math.min(100, shown)}%`).rounded(RADIUS.md).bg(tint)))
        .when(tick !== null, (el) => el.child(div().id(`pace-${limit.id}`).absolute().top(-3).bottom(-3).w(2).left(`${Math.min(99.5, tick)}%`).rounded_full().bg(t.foreground).tooltip(`Le trait marque ${showUsed ? "le temps écoulé" : "le temps restant"} de la fenêtre`))))
      .child(h_flex().gap(12).items_center().justify_between().text_size(TEXT.note).text_color(t.muted)
        .child(div().min_w(0).truncate().child(over ? "Remise à zéro passée depuis ce relevé" : reset))
        .when(pace !== null, (el) => el.child(h_flex().gap(5).flex_none().items_center().child(icon(PACES[pace].icon, 13, t[PACES[pace].tone])).child(PACES[pace].label)))));
}

function accountCard(account, given, t) {
  return v_flex().id(`account-${account.configDir}`).w_full().rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card).overflow_hidden()
    .child(h_flex().px(16).py(12).gap(10).items_center()
      .child(icon("bot", 16, t.muted)).child(div().font_medium().child(account.name))
      .when(Boolean(account.plan), (el) => el.child(badge(account.plan, t.info)))
      .when(Boolean(account.email), (el) => el.child(emailLine(account.email, given.shownEmails, t)))
      .child(div().flex_1())
      .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(account.readAt ? `Relevé ${ago(account.readAt, given.now) === "à l'instant" ? "à l'instant" : `il y a ${ago(account.readAt, given.now)}`}` : tildePath(account.configDir, execHome()))))
    .when(account.problem !== null, (el) => el.child(div().px(16).pb(12).whitespace_normal().text_size(TEXT.note).text_color(t.warning).child(account.problem ?? "")))
    .children(account.windows.map((limit) => limitRow(limit, given, t)))
    .when(account.windows.length === 0, (el) => el.child(div().px(16).pb(14).child(note(account.email
      ? "Claude n'a donné aucune limite pour ce compte."
      : "Aucun relevé : « Relire » les demande à Claude.", t))));
}

/** `given`: { showUsed, now, shownEmails }. Logins with a reading first. */
export function limitsList(accounts, given, t) {
  if (accounts.length === 0) return emptyState("no-account", "bot", "Aucun compte Claude", "Connecte Claude Code dans un terminal pour voir ses limites ici.", t);
  return v_flex().w_full().gap(16).children(distinctLogins(accounts).map((account) => accountCard(account, given, t)));
}
