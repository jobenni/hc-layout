// What the readers of archives, notebooks, books and very large texts work out alone. No host call here.

// ── Archives, as `tar -tv` lists them ─────────────────────────────────────────────────────────────

const LISTED = /^(\S)\S*\s+\S+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+[\d:]+\s(.*)$/;

/** @returns {{ path: string, name: string, kind: "file" | "directory", size: number }[]} folders nobody listed included. */
export function archiveEntries(listing) {
  const entries = new Map();
  const add = (path, kind, size) => { if (!entries.has(path)) entries.set(path, { path, name: path.split("/").at(-1), kind, size }); };
  for (const line of listing.split("\n")) {
    const [, type, size, written] = LISTED.exec(line) ?? [];
    if (written === undefined) continue;
    const path = (type === "l" ? written.split(" -> ")[0] : written).replace(/^\.\//, "").replace(/\/+$/, "");
    if (path === "" || path === ".") continue;
    path.split("/").slice(0, -1).forEach((_part, index, parts) => add(parts.slice(0, index + 1).join("/"), "directory", 0));
    add(path, type === "d" ? "directory" : "file", Number(size));
  }
  return [...entries.values()];
}

/** What one folder of the archive holds, folders first; "" is its root. */
export function entriesIn(entries, folder) {
  const prefix = folder === "" ? "" : `${folder}/`;
  return entries.filter(({ path }) => path.startsWith(prefix) && path.length > prefix.length && !path.slice(prefix.length).includes("/"))
    .sort((a, b) => Number(b.kind === "directory") - Number(a.kind === "directory") || a.name.localeCompare(b.name, "fr", { numeric: true }));
}

/** zipinfo writes the kind of an encrypted entry in capitals: « TX », « BX ». */
export const isLockedZip = (listing) => /^[-?]\S*\s+\S+\s+\S+\s+\d+\s+[TB]/m.test(listing);

/** tar reads the name of an entry as a pattern. */
export const literalPattern = (path) => path.replace(/[*?[\]\\]/g, "\\$&");

// ── Notebooks ─────────────────────────────────────────────────────────────────────────────────────

const joined = (text) => (Array.isArray(text) ? text.join("") : String(text ?? ""));
const withoutColors = (text) => text.replace(/\u001b\[[0-9;]*m/g, "");

function outputOf(output) {
  if (output.output_type === "stream") return { kind: "text", text: withoutColors(joined(output.text)), isError: output.name === "stderr" };
  if (output.output_type === "error") return { kind: "text", text: withoutColors(joined((output.traceback ?? []).join("\n")) || `${output.ename} : ${output.evalue}`), isError: true };
  const data = output.data ?? {};
  const picture = ["image/png", "image/jpeg"].find((type) => data[type]);
  if (picture) return { kind: "picture", base64: joined(data[picture]).replace(/\s/g, ""), type: picture.slice(6) };
  if (data["text/markdown"]) return { kind: "markdown", text: joined(data["text/markdown"]) };
  return data["text/plain"] ? { kind: "text", text: joined(data["text/plain"]), isError: false } : null;
}

/** @returns {{ language: string, cells: ({ kind: "markdown", text: string } | { kind: "code", text: string, count: number | null, outputs: object[] })[] } | null} null when it is no notebook. */
export function readNotebook(text) {
  let notebook;
  try {
    notebook = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(notebook?.cells)) return null;
  const cells = notebook.cells.map((cell) => (cell.cell_type === "code"
    ? { kind: "code", text: joined(cell.source), count: cell.execution_count ?? null, outputs: (cell.outputs ?? []).map(outputOf).filter(Boolean) }
    : { kind: "markdown", text: cell.cell_type === "raw" ? `\`\`\`\n${joined(cell.source)}\n\`\`\`` : joined(cell.source) }));
  return { language: notebook.metadata?.kernelspec?.language ?? notebook.metadata?.language_info?.name ?? "python", cells };
}

// ── Books ─────────────────────────────────────────────────────────────────────────────────────────

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", hellip: "…", mdash: ", ", ndash: "–", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ecirc: "ê" };
const unescaped = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name) => {
  if (name[0] !== "#") return ENTITIES[name] ?? whole;
  const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const attribute = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((one) => one !== undefined) ?? null;

export const packagePath = (container) => attribute(/<rootfile\b[^>]*>/.exec(container)?.[0] ?? "", "full-path");

/** A book's title and the files of its text, in reading order, as paths of the archive. */
export function bookSpine(opf, opfPath) {
  const folder = opfPath.split("/").slice(0, -1);
  const resolved = (href) => decodeURIComponent(href.split("#")[0]).split("/").reduce((path, part) => (part === ".." ? path.slice(0, -1) : part === "." ? path : [...path, part]), folder).join("/");
  const files = new Map([...opf.matchAll(/<(?:opf:)?item\b[^>]*>/g)].map(([tag]) => [attribute(tag, "id"), attribute(tag, "href")]));
  const chapters = [...opf.matchAll(/<(?:opf:)?itemref\b[^>]*>/g)].map(([tag]) => files.get(attribute(tag, "idref"))).filter(Boolean).map(resolved);
  return { title: unescaped((/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/.exec(opf)?.[1] ?? "").trim()), chapters };
}

/** A chapter's page as Markdown: its titles, paragraphs, lists and emphasis; the rest is only text. */
export function chapterText(html) {
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? html;
  const text = body.replace(/<(script|style|head)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, "").replace(/\s+/g, " ")
    .replace(/<h([1-6])\b[^>]*>/gi, (_tag, level) => `\n\n${"#".repeat(Number(level))} `).replace(/<li\b[^>]*>/gi, "\n- ").replace(/<br\b[^>]*>/gi, "  \n").replace(/<hr\b[^>]*>/gi, "\n\n---\n\n")
    .replace(/<\/?(?:strong|b)\b[^>]*>/gi, "**").replace(/<\/?(?:em|i)\b[^>]*>/gi, "*").replace(/<\/?(?:p|div|section|blockquote|ul|ol|h[1-6]|tr|table)\b[^>]*>/gi, "\n\n").replace(/<[^>]*>/g, "");
  return unescaped(text).split("\n").map((line) => line.trimStart()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ── PDF ───────────────────────────────────────────────────────────────────────────────────────────

const plain = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** The pages, from 1, that hold `query`, once per time it is there. `text`: pdftotext's, a form feed after each page. */
export function pagesWith(text, query) {
  const wanted = plain(query.trim());
  if (wanted === "") return [];
  return text.split("\f").flatMap((page, index) => Array(plain(page).split(wanted).length - 1).fill(index + 1));
}

export const PDF_BATCH = 6;
/** The batch of pages to draw to see page `page`: { from, to }, from 1. */
export function batchOf(page, pages) {
  const from = Math.floor((page - 1) / PDF_BATCH) * PDF_BATCH + 1;
  return { from, to: Math.min(pages, from + PDF_BATCH - 1) };
}
/** « 4,0 s » is for turns: a sound lasts « 3:07 ». */
export const playingTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
