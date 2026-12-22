// What the composer understands of the text typed, and the words of its choices. No host call here.

export const RUNTIME_MODES = [
  { id: "default", label: "Supervisé", icon: "lock", detail: "Demande avant chaque commande ou modification" },
  { id: "acceptEdits", label: "Modifications acceptées", icon: "file-pen", detail: "Modifie les fichiers, demande pour le reste" },
  { id: "auto", label: "Automatique", icon: "shield-check", detail: "Agit seul et demande pour ce qui est risqué" },
  { id: "bypassPermissions", label: "Accès complet", icon: "lock-open", detail: "Ne demande jamais" },
];
export const EFFORT_LABELS = { low: "Faible", medium: "Moyen", high: "Élevé", xhigh: "Très élevé", max: "Maximal" };

/** What each optional part of the composer's foot takes, in px. */
const FOOTER_PARTS = { stash: 52, limit: 112, context: 64 };
const LABELS_NEED = 540;
const FIGURES_NEED = 450;

/** What the foot of the composer can spell out in `width` px: the choices' labels (`roomy`), then the figures. */
export function footerRoom({ width, hasStash, hasLimit, hasContext }) {
  const stash = hasStash ? FOOTER_PARTS.stash : 0;
  const figures = (hasLimit ? FOOTER_PARTS.limit : 0) + (hasContext ? FOOTER_PARTS.context : 0);
  return { roomy: width - stash - figures >= LABELS_NEED, showsFigures: width - stash >= FIGURES_NEED };
}

/** The models whose name, id or description hold every word, favourites first, each side in the engine's order. */
export function matchingModels(models, query, favorites) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const found = models.filter(({ id, name, description }) => words.every((word) => plain(`${name} ${id} ${description}`).includes(word)));
  return [...found.filter(({ id }) => favorites.includes(id)), ...found.filter(({ id }) => !favorites.includes(id))];
}

const EFFORT_ORDER = Object.keys(EFFORT_LABELS);

/** The next effort up (1) or down (-1) among those the model has; null at either end. */
export function effortBeside(effort, efforts, direction) {
  const offered = EFFORT_ORDER.filter((one) => efforts.includes(one));
  return offered[offered.indexOf(effort) + direction] ?? null;
}

/**
 * The « @file », « /command », « #pull request », « $skill » or « :skill » (its text) being typed at the cursor, or null.
 * A command only opens at the very start of the message; the others after a space or at a line's start.
 */
export function triggerAt(text, cursor) {
  const before = text.slice(0, cursor);
  const command = before.match(/^\/(\S*)$/);
  if (command) return { kind: "command", query: command[1], start: 0, end: cursor };
  const file = before.match(/(?:^|\s)@([^\s@]*)$/);
  if (file) return { kind: "file", query: file[1], start: cursor - file[1].length - 1, end: cursor };
  const pull = before.match(/(?:^|\s)#([^\s#]*)$/);
  if (pull) return { kind: "pull", query: pull[1], start: cursor - pull[1].length - 1, end: cursor };
  const skill = before.match(/(?:^|\s)([$:])(|[a-z][\w:-]*)$/i);
  // « Voici : » ends with a colon alone: only a letter after it asks for a skill.
  if (skill && (skill[1] === "$" || skill[2] !== "")) return { kind: skill[1] === "$" ? "skill" : "skillText", query: skill[2], start: cursor - skill[2].length - 1, end: cursor };
  return null;
}

/** The text and cursor once `inserted` replaced the trigger, followed by one space. */
export function replaceTrigger(text, trigger, inserted) {
  const rest = text.slice(trigger.end);
  const spaced = rest.startsWith(" ") ? inserted : `${inserted} `;
  const next = text.slice(0, trigger.start) + spaced + rest;
  return { text: next, cursor: trigger.start + spaced.length + (rest.startsWith(" ") ? 1 : 0) };
}

const plain = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Commands whose name starts with the query, then those that hold it, then those described with it. */
export function matchingCommands(commands, query, limit = 40) {
  const wanted = plain(query);
  const rank = (command) => {
    const name = plain(command.name);
    if (name.startsWith(wanted)) return 0;
    if (name.includes(wanted)) return 1;
    return plain(command.description).includes(wanted) ? 2 : 3;
  };
  return commands.map((command) => ({ command, rank: rank(command) })).filter((entry) => entry.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.command.name.localeCompare(b.command.name)).slice(0, limit).map((entry) => entry.command);
}

/** Claude's own commands, which are no skills. */
const BUILT_IN = new Set(["compact", "clear", "goal", "usage", "context", "reload-skills", "reload-plugins", "agents", "auto-mode-setup", "autocompact", "color", "config", "output-style", "effort", "fast", "focus", "heapdump", "mcp", "import", "model", "rename", "usage-credits", "extra-usage", "insights", "recap", "list-agents", "advisor", "doctor", "workflow-launch-exec", "send-to-project"]);

const isSkill = ({ name }) => !BUILT_IN.has(name) && !name.startsWith("__");
export const matchingSkills = (commands, query) => matchingCommands(commands.filter(isSkill), query);
export const withoutSkills = (commands) => commands.filter((command) => !isSkill(command));

/** How a skill is asked for: as a command where Claude reads one, at the start of the message, else in words. */
export const skillMention = (name, start) => (start === 0 ? `/${name}` : `le skill « ${name} »`);

/** Where a skill's text may be, nearest first. A plugin's name comes before the colon. */
export function skillFiles(name, { folder, configDir }) {
  const own = name.split(":").at(-1);
  return [`${folder}/.claude/skills/${own}/SKILL.md`, `${configDir}/skills/${own}/SKILL.md`];
}
/** A skill's text without its header. */
export const skillBody = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, "").trim();

/** What `current` has that `previous` had not, in one piece: { start, end } in `current`. */
export function insertedPart(previous, current) {
  let start = 0;
  while (start < previous.length && previous[start] === current[start]) start += 1;
  let left = 0;
  while (left < previous.length - start && left < current.length - start && previous.at(-1 - left) === current.at(-1 - left)) left += 1;
  return { start, end: current.length - left };
}

const KEY_SHAPES = [
  { label: "clé Anthropic", shape: /sk-ant-[\w-]{20,}/g },
  { label: "clé OpenRouter", shape: /sk-or-[\w-]{20,}/g },
  { label: "clé OpenAI", shape: /\bsk-[\w-]{32,}/g },
  { label: "jeton GitHub", shape: /\b(?:gh[pousr]_\w{30,}|github_pat_\w{30,})/g },
  { label: "jeton GitLab", shape: /\bglpat-[\w-]{20,}/g },
  { label: "clé AWS", shape: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { label: "clé Google", shape: /\bAIza[\w-]{35}/g },
  { label: "jeton Slack", shape: /\bxox[abposr]-[\w-]{10,}/g },
  { label: "clé Stripe", shape: /\b[sr]k_live_\w{20,}/g },
  { label: "clé privée", shape: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
];
const SHORTEST_KEY = 16;

/** The text with each key of a known shape replaced by a mark, and what they were: a paste may hold some. */
export function withoutKeys(text) {
  if (text.length < SHORTEST_KEY) return { text, found: [] };
  const found = [];
  const clean = KEY_SHAPES.reduce((left, { label, shape }) => left.replace(shape, () => { found.push(label); return `[${label} ${label.startsWith("jeton") ? "retiré" : "retirée"}]`; }), text);
  return { text: clean, found };
}

/** « Une clé Anthropic était dans ce que tu as collé… ». */
export function keysWarning(found) {
  const kinds = [...new Set(found)];
  const what = kinds.length > 1 ? `Des secrets étaient dans ce que tu as collé (${kinds.join(", ")})` : `${kinds[0].startsWith("jeton") ? "Un" : "Une"} ${kinds[0]} était dans ce que tu as collé`;
  return `${what}. Rien n'en est gardé ni envoyé. Cmd+Maj+V colle tel quel.`;
}

/**
 * Shift+Enter in a list, a quote or an open fence: the next line starts like this one. `cursor` is just after the line
 * break. An empty item ends the list. Null when there is nothing to go on with.
 */
export function continuedLine(text, cursor) {
  const start = text.lastIndexOf("\n", cursor - 2) + 1;
  const line = text.slice(start, cursor - 1);
  const isInFence = (text.slice(0, start).match(/^\s*(```|~~~)/gm) ?? []).length % 2 === 1;
  const [, indent] = line.match(/^(\s*)/);
  const go = (lead) => (lead === "" ? null : { text: text.slice(0, cursor) + lead + text.slice(cursor), cursor: cursor + lead.length });
  if (isInFence) return /^\s*(```|~~~)/.test(line) ? null : go(indent);
  const [, mark, , box = "", space, words] = line.slice(indent.length).match(/^([-*+]|(\d+)[.)])( \[[ xX]\])?(\s+)(.*)$/) ?? line.slice(indent.length).match(/^(>)()()(\s?)(.*)$/) ?? [];
  if (mark === undefined) return null;
  if (words.trim() === "") return { text: text.slice(0, start) + text.slice(cursor), cursor: start };
  const next = /^\d/.test(mark) ? `${parseInt(mark, 10) + 1}${mark.at(-1)}` : mark;
  return go(indent + next + (box ? " [ ]" : "") + space);
}

const COLD_AFTER_MS = 3600000;
const WORTH_COMPACTING = 40000;

/**
 * How long since the last exchange when its cache has surely gone (it lasts an hour at most) and the context is big
 * enough for a compaction to pay; null otherwise. `lastAt`: when the last item was said.
 */
export function coldFor({ context, lastAt, now }) {
  if (!context || !lastAt || context.usedTokens < WORTH_COMPACTING) return null;
  const elapsed = now - Date.parse(lastAt);
  return elapsed >= COLD_AFTER_MS ? elapsed : null;
}

/** The branch of one of several threads that get the same message: the words asked, then the model. */
export function branchForModel(text, model) {
  const slug = (words) => plain(words).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${slug(text).split("-").slice(0, 6).join("-") || "essai"}-${slug(model.replace(/^claude-/, ""))}`;
}

/**
 * Enter in a text area inserts a line break before it submits. The text to send is the one from before that break,
 * wherever the cursor was; text whose last change is something else is sent as it is.
 */
export function withoutSubmitBreak(previous, current) {
  if (current.length !== previous.length + 1) return current;
  let at = 0;
  while (at < previous.length && previous[at] === current[at]) at += 1;
  while (at > 0 && current[at] !== "\n" && current[at - 1] === "\n") at -= 1;
  return current[at] === "\n" && current.slice(0, at) + current.slice(at + 1) === previous ? previous : current;
}

/** Where files are cited in a message: « @src/a.ts », not an address nor a lone « @mot ». */
export function mentionsIn(text) {
  return [...text.matchAll(/(^|\s)@([^\s@]*[./][^\s@]*[^\s@.,;:!?)])/g)].map(([whole, space, path]) => ({ path, whole: whole.slice(space.length) })).reduce((found, { path, whole }) => {
    const start = text.indexOf(whole, found.at(-1)?.end ?? 0);
    return [...found, { path, start, end: start + whole.length }];
  }, []);
}

/** A thread cited for Claude to read when it needs it: its transcript is a file of the login that runs it. */
export function threadCitation({ id, title, folder }, configDir) {
  const transcript = configDir ? `, transcription ${configDir}/projects/${folder.replace(/[^a-zA-Z0-9]/g, "-")}/${id}.jsonl` : "";
  return `le thread « ${title.replace(/[«»]/g, "'")} » (session Claude ${id}${transcript})`;
}

/** The threads a message cites, where they stand. */
export function threadsIn(text) {
  return [...text.matchAll(/le thread « ([^«»]+) » \(session Claude ([\w-]+)[^()]*\)/g)].map((match) => ({ title: match[1], id: match[2], start: match.index, end: match.index + match[0].length }));
}
/** The pull requests a message cites as « #12 (https://…) ». */
export function pullsIn(text) {
  return [...text.matchAll(/#(\d+) \((https:\/\/[^()\s]+)\)/g)].map((match) => ({ number: Number(match[1]), url: match[2], start: match.index, end: match.index + match[0].length }));
}

const BIG_PASTE = 32 * 1024;

/** What was just pasted when it is too long to stay in the message, and the message without it; null otherwise. */
export function bigPaste(previous, current, cursor) {
  const added = current.length - previous.length;
  if (added < BIG_PASTE) return null;
  return { pasted: current.slice(cursor - added, cursor), text: current.slice(0, cursor - added) + current.slice(cursor), cursor: cursor - added };
}

/** A passage as a Markdown quote. */
export const quoted = (text) => text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/**
 * `addition` after what is already written, ready to go on typing: a passage stands between blank lines, a word or
 * a « @file » that ends with a space goes on the same line.
 */
export function withAddition(text, addition) {
  if (addition === "") return text;
  if (addition.endsWith(" ") && !addition.includes("\n")) return `${text}${text === "" || /\s$/.test(text) ? "" : " "}${addition}`;
  return `${text.trim() === "" ? "" : `${text.trimEnd()}\n\n`}${addition}\n\n`;
}

/**
 * Walks the messages already sent, `sent` oldest first. `at` is the one shown (null: what was being typed).
 * Gives the next position, null when it is back to the empty composer, or `at` itself when there is nowhere to go.
 */
export function recallStep(sent, at, direction) {
  if (sent.length === 0) return at;
  const next = (at ?? sent.length) + direction;
  if (next >= sent.length) return null;
  return Math.max(0, next);
}

const IMAGE = /\.(png|jpe?g|gif|webp|heic|bmp|tiff?|svg)$/i;
export const attachmentKind = (path) => (IMAGE.test(path) ? "image" : "file");

/** Adds paths that are not attached yet. */
export const addAttachments = (attached, paths) => [...attached, ...paths.filter((path) => !attached.includes(path))];

/** The answers of a question panel as thread.respond takes them, or null while one is missing. */
export function questionAnswers(questions, picked, written) {
  const answers = {};
  for (const [index, { question }] of questions.entries()) {
    const own = (written[index] ?? "").trim();
    const labels = own ? [own] : picked[index] ?? [];
    if (labels.length === 0) return null;
    answers[question] = labels.join(", ");
  }
  return answers;
}

/** What the main button does for the state of the thread and of the text. */
export function sendAction({ running, elsewhere, hasContent }) {
  if (elsewhere) return hasContent ? "blocked" : "none";
  if (running) return hasContent ? "queue" : "stop";
  return hasContent ? "send" : "none";
}

const SHOWN_ALREADY = { Bash: ["command"] };
/** What a diff shows of the tools that write files. */
const SHOWN_BY_DIFF = ["file_path", "content", "old_string", "new_string", "edits"];

/** The fields of an approval's input the panel has not drawn yet. */
export function fieldsToShow({ tool, diff, input }) {
  const drawn = [...(SHOWN_ALREADY[tool] ?? []), ...(diff ? SHOWN_BY_DIFF : [])];
  return (input ?? []).filter(({ name }) => !drawn.includes(name));
}

const EFFECTS = { allow: "Sans demander", ask: "En demandant", deny: "Interdit", directory: "Dossier ouvert en plus", mode: "Mode demandé" };

/**
 * What a folder brings, as the trust panel lists it, what runs first: { title, isRun, lines: { text, note?, server? }[] },
 * without the empty parts. `server`: a server that stays off unless it is named in the answer.
 */
export function trustParts({ hooks, helpers, servers, permissions, env, plugins, instructions, others, unreadable }) {
  const plainLines = (list) => list.map((text) => ({ text }));
  return [
    { title: "Commandes lancées toutes seules (hooks)", isRun: true, lines: hooks.map(({ event, matcher, command, file }) => ({ text: command, note: [event, matcher, file].filter(Boolean).join(" · ") })) },
    { title: "Autres commandes des réglages", isRun: true, lines: helpers.map(({ setting, command, file }) => ({ text: command, note: `${setting} · ${file}` })) },
    { title: "Serveurs MCP lancés", isRun: true, lines: servers.filter(({ needsApproval }) => !needsApproval).map(serverLine) },
    { title: "Serveurs MCP éteints, sauf ceux que tu coches", isRun: true, lines: servers.filter(({ needsApproval }) => needsApproval).map((server) => ({ ...serverLine(server), server: server.name })) },
    { title: "Permissions", isRun: true, lines: permissions.map(({ effect, rule, file }) => ({ text: rule, note: `${EFFECTS[effect]} · ${file}` })) },
    { title: "Plugins", isRun: true, lines: plainLines(plugins) },
    { title: "Variables données à Claude", isRun: false, lines: plainLines(env) },
    { title: "Consignes lues par Claude", isRun: false, lines: plainLines(instructions) },
    { title: "Skills, commandes et agents", isRun: false, lines: plainLines(others) },
    { title: "Fichiers illisibles : leur contenu n'est pas dans cette liste", isRun: true, lines: plainLines(unreadable) },
  ].filter(({ lines }) => lines.length > 0);
}
const serverLine = ({ name, command, env, file }) => ({ text: `${name} : ${command}`, note: [file, env.length > 0 ? `variables ${env.join(", ")}` : null].filter(Boolean).join(" · ") });
