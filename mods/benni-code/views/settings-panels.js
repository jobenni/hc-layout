// The sections of the settings page: each gives the groups to stack in the page's column.
// `page` is the screen (settings.js): its engine, its Herdr settings, its fields and which menu is open.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec, layout, machines, pickFolder, run, settings, themes, updates } from "herdr";
import { badge, button, emptyState, iconButton, label, notice, skeletonLine, toggle } from "../ui/controls.js";
import { ago, clock, plural, tildePath } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT, isDark, monoFont } from "../ui/tokens.js";
import { isEngineFree } from "../client-state.js";
import { EFFORT_LABELS, RUNTIME_MODES } from "./composer-model.js";
import { DETAILS_BLOCKS, blockOrder, isShown, movedBlock } from "./details-model.js";
import { note, selectMenu, settingRow, settingsGroup, textBox } from "./settings-page.js";
import { isNewer, matchingArchives, themePair, threadsAtWork } from "./settings-model.js";
import { fontMenu, preferenceGroup, preferenceRows } from "./settings-rows.js";
import { ALERT_CHOICES, alertChoice, chooseAlerts } from "./notifications.js";
import { benniPanel } from "./settings-benni.js";
import { projectsPanel } from "./settings-projects.js";
import { worktreesReport } from "./settings-worktrees.js";
import { TOOL_VISIBILITIES, chooseToolVisibility, toolVisibility } from "./chat-tools.js";
import { emailLine } from "./usage-limits.js";
import { execHome } from "../client.js";

const LAST_MODEL = "last";
const NEVER = "never";
const IDLE_MINUTES = [10, 30, 45, 60, 240];
const FETCH_MINUTES = [5, 15, 30, 60];
const AGENT_THREADS = [0, 3, 5, 10, 20, 50];
const AGENT_DEPTHS = [1, 2, 3, 5];
const wait = (minutes) => (minutes < 60 ? `${minutes} minutes` : plural(minutes / 60, "heure"));
const SETTLE_CHOICES = [1, 3, 7, 14, 30];
const TERMINAL_SIZES = [12, 13, 14, 15, 16, 17, 18, 20];
const HERDR_DEFAULT = "herdr-default";
const LICENCES = [
  { id: "reference", title: "Interface et code repris", detail: "Licence MIT, avis de l'auteur d'origine", file: "ui/LICENSE-reference.txt" },
  { id: "lucide", title: "Icônes Lucide", detail: "Licence ISC", file: "icons/LICENSE-lucide.txt" },
];

const engineChange = (page, change) => (cx) => page.engine.act(cx, "settings.change", change);
const waiting = (t) => v_flex().gap(16).children([260, 320, 220].map((width) => skeletonLine(width, t, 12)));

function general(page, t) {
  const { confirmDelete } = page.engine.shell.settings;
  const sounds = page.herdr.value?.sounds ?? {};
  const heard = sounds.enabled !== false;
  return [
    settingsGroup("general", "Général", t, { rows: [
      page.row("confirm-delete", "Une question avant de supprimer un thread archivé.", toggle("confirm-delete", confirmDelete, t, engineChange(page, { confirmDelete: !confirmDelete })), t),
      ...preferenceRows(page, "general", 0, t), ...preferenceRows(page, "general", 2, t),
    ] }),
    settingsGroup("alerts", "Alertes", t, { rows: [
      page.row("alerts", "Quand un thread finit, échoue ou t'attend. Rien ne sonne pour celui que tu regardes.", selectMenu(page, "alerts", ALERT_CHOICES, alertChoice(), t, (id) => chooseAlerts(id), { width: 230 }), t),
      ...preferenceRows(page, "general", 1, t),
      page.row("sounds", "Quand un agent ouvert dans un terminal a fini ou attend une réponse.", toggle("sounds", heard, t, (cx) => page.herdr.change({ sounds: { ...sounds, enabled: !heard } }, cx), { disabled: page.herdr.value === null }), t),
    ] }),
    preferenceGroup(page, "sidebar-choices", "general", 3, "Barre latérale", t),
  ];
}

const CONTRASTS = [{ id: 1, label: "Celui des programmes" }, { id: 1.6, label: "Un peu renforcé" }, { id: 3, label: "Renforcé" }, { id: 4.5, label: "Fort" }, { id: 7, label: "Maximal" }];

function themeCards(page, light, t) {
  const pair = themePair(layout()?.theme ?? page.herdr.value?.theme);
  const side = light ? "light" : "dark";
  const pick = (name) => () => run("app.theme", { name });
  return h_flex().w_full().px(16).pb(14).gap(8).flex_wrap().children(themes().filter((one) => one.light === light).map(({ name, colors }) => {
    const on = pair[side] === name;
    return v_flex().id(`theme-${side}-${name}`).w(134).h(58).p(9).justify_between().rounded(RADIUS.lg).bg(colors.background).cursor_pointer().tooltip(name)
      .border_color(on ? t.primary : t.borderStrong).when(on, (el) => el.border_2()).when(!on, (el) => el.border_1().hover((s) => s.border_color(t.muted))).on_click(pick(name))
      .child(div().truncate().text_size(TEXT.note).text_color(colors.foreground).child(name))
      .child(h_flex().gap(4).children(["ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6"].filter((key) => colors[key]).map((key) => div().size(9).rounded_full().bg(colors[key]))));
  }));
}

function detailsCard(page, t) {
  const { details } = page.engine.shell.settings;
  const save = (change) => engineChange(page, { details: { ...details, ...change } });
  const shown = (block) => isShown(block, details.visible);
  const move = (block, by, name, hint) => {
    const order = shown(block) ? movedBlock(details, block.id, by) : null;
    return iconButton(`${name}-${block.id}`, by < 0 ? "chevron-up" : "chevron-down", hint, t, save({ order }), { size: 24, disabled: order === null });
  };
  return settingsGroup("details", "Carte de détails", t, { description: "Les lignes de la carte en haut à droite d'un thread, dans leur ordre.", action: button("details-reset", "Tout remettre", "ghost", t, engineChange(page, { details: { visible: {}, order: [] } }), { icon: "rotate-ccw", height: 24 }),
    rows: blockOrder(details.order).map((id) => {
      const block = DETAILS_BLOCKS.find((one) => one.id === id);
      return h_flex().id(`row-details-${id}`).w_full().h(42).px(16).gap(12).items_center().when(page.lit === "details", (el) => el.bg(t.accent))
        .child(icon(block.icon, 15, t.muted)).child(label(block.label).text_color(shown(block) ? t.foreground : t.muted))
        .child(h_flex().gap(2).child(move(block, -1, "up", "Monter")).child(move(block, 1, "down", "Descendre")))
        .child(toggle(`show-${id}`, shown(block), t, save({ visible: { ...details.visible, [id]: !shown(block) } })));
    }) });
}

function appearance(page, t) {
  const own = page.herdr.value;
  if (!own) return [waiting(t)];
  const zoom = Number(settings().zoom) || 1;
  const sizes = [{ id: HERDR_DEFAULT, label: "Par défaut" }, ...TERMINAL_SIZES.map((size) => ({ id: size, label: `${size} px` }))];
  const modes = [{ id: "system", label: "Comme le système", icon: "monitor" }, { id: "light", label: "Clair", icon: "eye" }, { id: "dark", label: "Sombre", icon: "eye-off" }].map(({ id, label }) => ({ id, label }));
  const themeRow = (light) => v_flex().w_full().child(page.row(light ? "theme-light" : "theme-dark", `Les couleurs des terminaux en mode ${light ? "clair" : "sombre"}${light === !isDark() ? ", montré en ce moment" : ""}. Les écrans des threads gardent les leurs.`, null, t)).child(themeCards(page, light, t));
  return [
    settingsGroup("look", "Apparence", t, { description: "Ces choix sont ceux de Herdr : ils valent pour tous ses layouts qui n'ont pas les leurs.", rows: [
      page.row("appearance", "Le mode de toute la fenêtre.", selectMenu(page, "appearance", modes, own.appearance ?? "system", t, (id, cx) => page.herdr.change({ appearance: id === "system" ? null : id }, cx), { width: 190 }), t),
      page.row("zoom", "Textes, boutons et terminaux ensemble.", h_flex().gap(4).items_center()
        .child(iconButton("zoom-out", "minus", "Réduire", t, () => run("app.zoom_out")))
        .child(div().id("zoom-now").w(56).text_center().text_size(TEXT.row).cursor_pointer().tooltip("Revenir à 100 %").on_click(() => run("app.zoom_reset")).child(`${Math.round(zoom * 100)} %`))
        .child(iconButton("zoom-in", "plus", "Agrandir", t, () => run("app.zoom_in"))), t),
      ...preferenceRows(page, "appearance", 0, t),
    ] }),
    settingsGroup("fonts", "Polices", t, { rows: [
      page.row("ui-font", "Menus, listes et conversations.", fontMenu(page, "ui-font", own.ui_font ?? null, (ui_font, cx) => page.herdr.change({ ui_font }, cx), t), t),
      page.row("font", `Commandes, diffs et terminaux : ${monoFont()} en ce moment.`, fontMenu(page, "font", own.font ?? null, (font, cx) => page.herdr.change({ font }, cx), t), t),
      page.row("font-size", "Sans toucher au reste de l'interface.", selectMenu(page, "font-size", sizes, own.font_size ?? HERDR_DEFAULT, t, (id, cx) => page.herdr.change({ font_size: id === HERDR_DEFAULT ? null : id }, cx), { width: 130 }), t),
      page.row("contrast", "Éclaircit ou fonce ce qui se lit mal sur son fond.", selectMenu(page, "contrast", CONTRASTS, own.minimum_contrast ?? 1, t, (id, cx) => page.herdr.change({ minimum_contrast: id === 1 ? null : id }, cx), { width: 210 }), t),
      ...preferenceRows(page, "appearance", 1, t),
    ] }),
    settingsGroup("themes", "Thèmes", t, { rows: [themeRow(false), themeRow(true)] }),
    page.engine.shell ? detailsCard(page, t) : null,
  ];
}

const keyboard = (page, t) => page.keyEditor.render(page, t);

/** The version the engine runs, and the latest one once asked. The update shows its own terminal. */
function claudeVersion(page, t) {
  const { claudeVersion: installed, claudeLatest: latest } = page;
  const isBehind = latest !== null && isNewer(installed, latest);
  const said = latest === null ? "Celui que le moteur lance." : isBehind ? `La version ${latest} est sortie. Les sessions ouvertes gardent la leur jusqu'à leur redémarrage.` : "C'est la dernière version.";
  return page.row("claude-version", said, h_flex().flex_none().gap(10).items_center().child(div().text_color(t.muted).child(installed ?? "…"))
    .child(isBehind ? button("claude-update", "Mettre à jour", "primary", t, (cx) => page.updateClaude(cx)) : button("claude-check", page.isLookingForClaude ? "Recherche…" : "Chercher", "outline", t, (cx) => page.lookForClaude(cx), { icon: "refresh-cw", disabled: page.isLookingForClaude === true })), t);
}

function accounts(page, t) {
  const { shell } = page.engine;
  const now = Date.now();
  const cards = shell.accounts.map((account) => {
    const used = shell.projects.filter(({ configDir }) => configDir === account.configDir).length;
    return v_flex().w_full().px(16).py(14).gap(6)
      .child(h_flex().gap(8).items_center().child(icon("bot", 15, t.muted)).child(div().font_medium().child(account.name)).when(Boolean(account.plan), (el) => el.child(badge(account.plan, t.info)))
        .when(account.email === null, (el) => el.child(badge("Abonnement inconnu", t.warning))).when(account.email !== null, (el) => el.child(emailLine(account.email ?? "", page.shownEmails, t))))
      .child(note([tildePath(account.configDir, execHome()), plural(used, "projet"), account.readAt ? `limites relevées ${clock(account.readAt, now)}` : null].filter(Boolean).join(" · "), t))
      .when(account.problem !== null, (el) => el.child(div().whitespace_normal().text_size(TEXT.note).text_color(t.warning).child(account.problem ?? "")))
      .when(account.models.length > 0, (el) => el.child(note(`Modèles : ${account.models.map(({ name }) => name).join(", ")}`, t)));
  });
  return [
    settingsGroup("accounts", "Comptes Claude", t, { description: "Un compte par dossier de configuration. Un projet garde celui de sa dernière session, ou celui que tu lui donnes.", rows: cards,
      action: button("refresh-accounts", page.isRefreshing ? "Lecture…" : "Relire les limites", "outline", t, (cx) => page.refreshAccounts(cx), { icon: "refresh-cw", disabled: page.isRefreshing }) }),
    settingsGroup("claude", "Programme", t, { rows: [claudeVersion(page, t)] }),
  ];
}

function threads(page, t) {
  const { settings: own, models } = page.engine.shell;
  const select = (id, options, value, change, width = 230) => selectMenu(page, id, options, value, t, (picked, cx) => page.engine.act(cx, "settings.change", change(picked)), { width });
  const flip = (id, key) => toggle(id, own[key], t, engineChange(page, { [key]: !own[key] }));
  const efforts = Object.entries(EFFORT_LABELS).map(([id, label]) => ({ id, label }));
  const days = [...new Set([...SETTLE_CHOICES, ...(own.settleAfterDays === null ? [] : [own.settleAfterDays])])].sort((a, b) => a - b);
  return [settingsGroup("threads", "Nouveaux threads", t, { description: "Ce qu'un thread prend quand tu ne choisis rien en le créant.", rows: [
    page.row("default-model", "Le premier de la liste de Claude sinon.", select("default-model", [{ id: LAST_MODEL, label: "Celui de Claude" }, ...models.map((model) => ({ id: model.id, label: model.name, detail: model.description }))], own.defaultModel ?? LAST_MODEL, (id) => ({ defaultModel: id === LAST_MODEL ? null : id })), t),
    page.row("default-effort", "Le temps que Claude prend pour réfléchir.", select("default-effort", efforts, own.defaultEffort, (defaultEffort) => ({ defaultEffort })), t),
    page.row("default-mode", RUNTIME_MODES.find(({ id }) => id === own.defaultRuntimeMode)?.detail ?? "", select("default-mode", RUNTIME_MODES, own.defaultRuntimeMode, (defaultRuntimeMode) => ({ defaultRuntimeMode })), t),
    page.row("new-thread-in", "Un worktree isole le travail dans sa propre branche.", select("new-thread-in", [{ id: "checkout", label: "Le checkout du projet" }, { id: "worktree", label: "Un worktree neuf" }], own.newThreadIn, (newThreadIn) => ({ newThreadIn })), t),
    page.row("fallback-model", "Pris quand Claude répond que le premier est indisponible.", select("fallback-model", [{ id: NEVER, label: "Aucun" }, ...models.map((model) => ({ id: model.id, label: model.name, detail: model.description }))], own.fallbackModel ?? NEVER, (id) => ({ fallbackModel: id === NEVER ? null : id })), t),
  ] }), settingsGroup("shelving", "Rangement", t, { rows: [
    page.row("settle", "Un thread sans mouvement passe dans « Classés » ; un message le ramène.", select("settle", [{ id: NEVER, label: "Jamais" }, ...days.map((count) => ({ id: count, label: `Après ${plural(count, "jour")}` }))], own.settleAfterDays ?? NEVER, (id) => ({ settleAfterDays: id === NEVER ? null : id })), t),
    page.row("settle-merged", "Fusionnée ou fermée, sauf si une autre pull request du thread est encore ouverte.", flip("settle-merged", "settleWhenMerged"), t),
  ] }), settingsGroup("limits", "Limites d'usage", t, { description: "Quand une limite de ton abonnement arrête Claude au milieu d'un tour. Chaque thread peut faire autrement, depuis son menu.", rows: [
    page.row("resume-at-reset", "Claude repart tout seul à l'heure de la remise à zéro.", flip("resume-at-reset", "resumeAtReset"), t),
    page.row("snooze-until-reset", "Le thread quitte les récents et revient à cette heure-là.", flip("snooze-until-reset", "snoozeUntilReset"), t),
  ] }), settingsGroup("context", "Contexte", t, { rows: [
    page.row("compact-idle", "Une conversation de plus de 200k jetons est résumée après ce repos, pendant que Claude l'a encore en mémoire.", select("compact-idle", [{ id: NEVER, label: "Jamais" }, ...IDLE_MINUTES.map((count) => ({ id: count, label: `Après ${wait(count)}` }))], own.compactIdleAfterMinutes ?? NEVER, (id) => ({ compactIdleAfterMinutes: id === NEVER ? null : id })), t),
  ] }), settingsGroup("agents", "Outils pour les agents", t, { description: "Dans les projets où tu les as ouverts, depuis leur fiche.", rows: [
    page.row("agent-threads", "Threads et tâches qu'un même thread peut lancer.", select("agent-threads", AGENT_THREADS.map((count) => ({ id: count, label: count === 0 ? "Aucun" : `${count} au plus` })), own.agentThreadsEach, (agentThreadsEach) => ({ agentThreadsEach })), t),
    page.row("agent-depth", "Un thread lancé peut en lancer d'autres, jusqu'à cette distance du tien.", select("agent-depth", AGENT_DEPTHS.map((count) => ({ id: count, label: plural(count, "étage") })), own.agentThreadsDepth, (agentThreadsDepth) => ({ agentThreadsDepth })), t),
  ] })];
}

const chat = (page, t) => [
  preferenceGroup(page, "writing", "chat", 0, "Écrire", t),
  preferenceGroup(page, "reading", "chat", 1, "Lire", t, { before: [page.row("tools-shown", TOOL_VISIBILITIES.find(({ id }) => id === toolVisibility()).detail, selectMenu(page, "tools-shown", TOOL_VISIBILITIES, toolVisibility(), t, (id) => chooseToolVisibility(id), { width: 230 }), t)] }),
  preferenceGroup(page, "beside", "chat", 2, "À côté du fil", t),
];

const review = (page, t) => [
  preferenceGroup(page, "review", "review", 0, "Pull requests et issues", t),
  preferenceGroup(page, "opening", "review", 1, "Ouvrir le panneau tout seul", t, { description: "Quand il est fermé. Ouvert, il garde ce que tu lis." }),
  preferenceGroup(page, "merging", "review", 2, "Fusion", t),
];

const terminals = (page, t) => [preferenceGroup(page, "terminals", "terminals", 0, "Terminaux", t)];
const forges = (page, t) => [page.forges.render(page.shownEmails, t)];

const MACHINE_STATES = { ready: { label: "Connectée", tone: "success" }, loading: { label: "Connexion…", tone: "info" }, unavailable: { label: "Injoignable", tone: "warning" } };
const machinesPanel = (page, t) => [settingsGroup("machines", "Machines", t, {
  description: "Celles où Herdr ouvre des terminaux. Les threads de cette app, eux, tournent tous sur ce Mac.",
  action: button("machines-manage", "Gérer dans Herdr", "outline", t, () => run("app.settings", { section: "machines" }), { trailing: "external-link" }),
  rows: machines().map(({ name, layout: state }) => h_flex().id(`machine-${name ?? "here"}`).w_full().min_h(44).px(16).gap(12).items_center().when(page.lit === "machines", (el) => el.bg(t.accent)).child(icon(name === null ? "monitor" : "server", 15, t.muted)).child(label(name ?? "Ce Mac")).child(badge(MACHINE_STATES[state].label, t[MACHINE_STATES[state].tone]))),
})];

function worktrees(page, t) {
  const saved = page.engine.shell.settings.worktreesFolder;
  const field = page.fields.worktrees;
  const keep = (cx) => { const worktreesFolder = field.value().trim(); if (worktreesFolder && worktreesFolder !== saved) page.engine.act(cx, "settings.change", { worktreesFolder }); };
  const pick = (cx) => cx.spawn(async (cx) => {
    const folder = await pickFolder({ prompt: "Choisir" });
    if (!folder) return;
    field.set_value(tildePath(folder, execHome()));
    keep(cx);
  });
  return [settingsGroup("worktrees", "Worktrees", t, { rows: [
    page.row("worktrees-folder", "Les nouveaux worktrees vont dans un dossier par dépôt. Ceux qui existent ne bougent pas.", h_flex().w(340).flex_none().gap(6).items_center()
      .child(div().flex_1().min_w(0).child(textBox(field, t))).child(iconButton("pick-worktrees", "folder-open", "Choisir un dossier", t, pick)).child(button("save-worktrees", "Enregistrer", "outline", t, keep, { height: 32, disabled: field.value().trim() === saved || field.value().trim() === "" })), t),
  ] }), worktreesReport(page, t)];
}

const fact = (id, name, value, t) => h_flex().id(`fact-${id}`).w_full().min_h(40).px(16).py(8).gap(16).items_center().child(div().w(170).flex_none().text_color(t.muted).child(name)).child(div().flex_1().min_w(0).whitespace_normal().child(value));

function maintenance(page, t) {
  const { engine, about } = page;
  const down = engine.problem !== null;
  const atWork = threadsAtWork(engine.shell.threads).length;
  const load = engine.topic("machine");
  const gigabytes = (bytes) => `${Math.round(bytes / 1e9)} Go`;
  const tone = (level) => ({ none: t.success, elevated: t.warning, severe: t.error })[level];
  const loadRow = (id, name, text, level) => h_flex().id(`load-${id}`).w_full().h(40).px(16).gap(16).items_center().child(div().w(170).flex_none().text_color(t.muted).child(name)).child(label(text)).child(badge({ none: "Normal", elevated: "Élevé", severe: "Critique" }[level], tone(level)));
  const isFree = isEngineFree(engine.shell);
  const restart = () => { page.question = {
    title: "Redémarrer le moteur ?", confirm: "Redémarrer", danger: false,
    body: "Aucun thread ne travaille. Il revient en quelques secondes, et les conversations restent.",
    run: (cx) => page.restartEngine(cx),
  }; };
  return [
    settingsGroup("engine", "Moteur", t, { description: "Le programme qui lance Claude et garde l'état des threads. Il continue fenêtre fermée.", action: button("restart-engine", "Redémarrer", "outline", t, (cx) => { restart(); cx.notify(); }, { icon: "refresh-cw", disabled: down || engine.isTrial || !isFree, hint: isFree ? null : "Possible quand plus aucun thread ne travaille ni n'attend de réponse" }), rows: [
      h_flex().w_full().min_h(40).px(16).gap(16).items_center().when(page.lit === "engine", (el) => el.bg(t.accent)).child(div().w(170).flex_none().text_color(t.muted).child("État")).child(badge(down ? "Arrêté" : "En marche", down ? t.error : t.success)).child(label(down ? engine.problem : atWork > 0 ? `${plural(atWork, "thread")} au travail` : "Au repos").text_color(t.muted)),
      fact("pid", "Processus", about ? `${about.pid}, Node ${about.node}` : "…", t),
      fact("threads", "Threads connus", String(engine.shell.threads.length), t),
      fact("folder", "Dossier d'état", tildePath(engine.folder, execHome()), t),
      page.row("engine-log", "Ce que le moteur a noté : ses démarrages et ses erreurs.", button("open-log", "Ouvrir", "outline", t, () => exec("open", ["-t", `${engine.folder}/engine.log`]), { trailing: "external-link", height: 24 }), t),
    ] }),
    settingsGroup("background", "En arrière-plan", t, { rows: [
      page.row("keep-awake", "Pendant qu'un agent travaille. L'écran peut s'éteindre.", toggle("keep-awake", engine.shell.settings.keepAwake, t, engineChange(page, { keepAwake: !engine.shell.settings.keepAwake })), t),
      page.row("git-fetch", "Un git fetch des projets qui ont un thread en cours : le retard sur la branche distante est alors juste.", selectMenu(page, "git-fetch", [{ id: NEVER, label: "Jamais" }, ...FETCH_MINUTES.map((count) => ({ id: count, label: count === 60 ? "Toutes les heures" : `Toutes les ${wait(count)}` }))], engine.shell.settings.gitFetchMinutes ?? NEVER, t, (id, cx) => page.engine.act(cx, "settings.change", { gitFetchMinutes: id === NEVER ? null : id }), { width: 210 }), t),
    ] }),
    settingsGroup("machine", "Charge de ce Mac", t, { rows: load ? [
      loadRow("cpu", "Processeur", `${Math.round(load.cpu.usedPercent)} % de ${plural(load.cpu.cores, "cœur")}`, load.cpu.level),
      loadRow("memory", "Mémoire", `${gigabytes(load.memory.usedBytes)} sur ${gigabytes(load.memory.totalBytes)}`, load.memory.level),
      loadRow("disk", "Disque", `${gigabytes(load.disk.freeBytes)} libres sur ${gigabytes(load.disk.totalBytes)}`, load.disk.level),
    ] : [div().p(16).child(skeletonLine(220, t))] }),
  ];
}

function about(page, t) {
  const { app, core } = updates();
  const { installed } = page;
  return [
    settingsGroup("versions", "Versions", t, { rows: [
      fact("herdr", "Herdr", app.available ? `${app.version}, ${app.available} disponible` : app.version, t),
      fact("core", "Terminaux (hc)", core.version ?? "Inconnue", t),
      fact("claude", "Claude Code", page.claudeVersion ?? "…", t),
      fact("layout", "Layout installé", installed ? `${installed.commit.slice(0, 7)}, posé le ${clock(installed.installed_at, Date.now())}` : "Pas de trace d'installation", t),
      ...(installed ? [h_flex().w_full().px(16).py(8).child(button("open-repository", "Voir le dépôt", "ghost", t, (cx) => cx.open_url(installed.repo.replace(/\.git$/, "")), { trailing: "external-link", height: 24 }))] : []),
    ] }),
    settingsGroup("licences", "Licences", t, { rows: LICENCES.map(({ id, title, detail, file }) => settingRow(`licence-${id}`, title, detail, t, button(`licence-open-${id}`, "Lire", "outline", t, () => exec("open", ["-t", `${appHome()}/mods/benni-code/${file}`]), { height: 24 }))) }),
  ];
}

function archives(page, t) {
  const { archived } = page;
  if (archived === null) return [waiting(t)];
  if (archived.length === 0) return [div().w_full().h(320).child(emptyState("no-archive", "archive", "Aucun thread archivé", "Archive un thread depuis son menu dans la barre latérale : il t'attend ici.", t))];
  const found = matchingArchives(archived, page.engine.shell.projects, page.fields.archives.value());
  const now = Date.now();
  const remove = (thread) => (cx) => page.engine.act(cx, "thread.delete", { id: thread.id }, (_result, cx) => page.loadArchives(cx));
  const ask = (thread) => (cx) => {
    if (!page.engine.shell.settings.confirmDelete) return remove(thread)(cx);
    page.question = { title: `Supprimer « ${thread.title} » ?`, body: "Il quitte cette app pour de bon. La transcription de Claude et son worktree restent sur le disque.", confirm: "Supprimer", run: remove(thread) };
    cx.notify();
  };
  return [
    textBox(page.fields.archives, t, { glyph: "search" }),
    found.length === 0 ? note("Aucun thread archivé ne correspond.", t) : settingsGroup("archives", plural(found.length, "thread archivé", "threads archivés"), t, { rows: found.map(({ thread, project }) => h_flex().id(`archive-${thread.id}`).w_full().px(16).py(10).gap(10).items_center()
      .child(v_flex().flex_1().min_w(0).gap(2).child(div().truncate().font_medium().child(thread.title)).child(div().truncate().text_size(TEXT.note).text_color(t.muted).child([project, thread.branch, `archivé ${ago(thread.archivedAt, now) === "à l'instant" ? "à l'instant" : `il y a ${ago(thread.archivedAt, now)}`}`].filter(Boolean).join(" · "))))
      .child(button(`restore-${thread.id}`, "Restaurer", "outline", t, (cx) => page.engine.act(cx, "thread.mark", { id: thread.id, archived: false }, (_result, cx) => page.loadArchives(cx)), { icon: "archive-restore", height: 24 }))
      .child(iconButton(`delete-${thread.id}`, "trash-2", "Supprimer", t, ask(thread), { size: 24 }))) }),
  ];
}

const update = (page, t) => [settingsGroup("layout-update", "Mises à jour du layout", t, { rows: page.layoutUpdate.rows(page, t) })];

const tools = (page, t) => [page.mcp.render(page, t)];

/** Sections that only read Herdr and this mod: they show while the engine is down, as on a Mac without Node. */
export const ENGINE_FREE_PANELS = new Set(["appearance", "keys", "terminals", "machines", "update", "benni", "about"]);

export const PANELS = { general, appearance, keys: keyboard, accounts, threads, tools, chat, review, terminals, forges, machines: machinesPanel, projects: projectsPanel, worktrees, maintenance, update, benni: benniPanel, about, archives };
export const engineDown = (problem, t) => notice("engine-problem", problem, "warning", t);
