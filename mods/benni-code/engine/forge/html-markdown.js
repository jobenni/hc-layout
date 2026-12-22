// Work items keep their text in HTML, comments included: the views read Markdown.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decoded = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? entity;
  const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
});

const attribute = (tag, name) => decoded(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((value) => value !== undefined) ?? "");

const WRAPPED = { b: "**", strong: "**", i: "_", em: "_", s: "~~", del: "~~", code: "`" };
const BLOCKS = new Set(["p", "div", "ul", "ol", "table", "tr", "blockquote", "section"]);

export function htmlToMarkdown(html) {
  const lists = [];
  const links = [];
  let isPreformatted = false;
  let markdown = "";
  for (const [token] of html.matchAll(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>|[^<]+|</gi)) {
    const [, slash, name] = /^<(\/?)([a-z][a-z0-9]*)/i.exec(token) ?? [];
    if (!name) {
      if (!token.startsWith("<!--")) markdown += isPreformatted ? decoded(token) : decoded(token.replace(/\s+/g, " "));
      continue;
    }
    const tag = name.toLowerCase();
    const isClosing = slash === "/";
    if (WRAPPED[tag] && !isPreformatted) markdown += WRAPPED[tag];
    else if (tag === "br") markdown += "\n";
    else if (tag === "pre") { isPreformatted = !isClosing; markdown += isClosing ? "\n```\n" : "\n```\n"; }
    else if (tag === "img") markdown += `![${attribute(token, "alt")}](${attribute(token, "src")})`;
    else if (tag === "a") {
      if (!isClosing) { links.push(attribute(token, "href")); markdown += "["; } else markdown += `](${links.pop() ?? ""})`;
    } else if (/^h[1-6]$/.test(tag)) markdown += isClosing ? "\n\n" : `\n\n${"#".repeat(Number(tag[1]))} `;
    else if (tag === "li") {
      const list = lists.at(-1);
      if (!isClosing) markdown += `\n${"  ".repeat(Math.max(0, lists.length - 1))}${list?.isOrdered ? `${(list.count += 1)}. ` : "- "}`;
    } else if (tag === "td" || tag === "th") markdown += isClosing ? " | " : "";
    else if (BLOCKS.has(tag)) {
      if (tag === "ul" || tag === "ol") { if (isClosing) lists.pop(); else lists.push({ isOrdered: tag === "ol", count: 0 }); }
      markdown += "\n";
    }
  }
  return markdown.replace(/(\*\*|__|~~)(\s*)\1/g, (_, _mark, space) => (space ? " " : "")).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
