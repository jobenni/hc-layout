// Light syntax coloring, one line at a time: enough for a diff, where an editor cannot be used. No host call here.
//
//   languageOf(path)          the editor's language name, or null
//   lineTokens(text, language)  [{ text, kind }] with kind null for plain text
//   cutTokens(tokens, columns)  the same as rows of at most `columns` characters, cut where rowStarts says

const LANGUAGES = {
  javascript: ["js", "mjs", "cjs", "jsx"], typescript: ["ts", "mts", "cts", "tsx"], json: ["json", "jsonc", "webmanifest"], python: ["py", "pyi"], rust: ["rs"], go: ["go"],
  bash: ["sh", "bash", "zsh", "fish"], css: ["css", "scss", "less"], html: ["html", "htm", "vue", "svelte", "xml", "svg", "xaml", "csproj", "props"], markdown: ["md", "mdx", "markdown"],
  yaml: ["yml", "yaml"], toml: ["toml"], sql: ["sql"], csharp: ["cs"], java: ["java"], kotlin: ["kt", "kts"], swift: ["swift"], ruby: ["rb"], php: ["php"], c: ["c", "h"], cpp: ["cpp", "cc", "cxx", "hpp", "hh"], lua: ["lua"], diff: ["diff", "patch"],
};
const BY_EXTENSION = new Map(Object.entries(LANGUAGES).flatMap(([language, extensions]) => extensions.map((extension) => [extension, language])));
const BY_NAME = { Dockerfile: "bash", Makefile: "bash", ".env": "bash", ".gitignore": "bash", ".zshrc": "bash", ".bashrc": "bash" };

export function languageOf(path) {
  const name = path.split("/").at(-1);
  return BY_NAME[name] ?? BY_EXTENSION.get(name.includes(".") ? name.split(".").at(-1).toLowerCase() : "") ?? null;
}

const words = (text) => new Set(text.split(" "));
const C_LIKE = "if else for while do switch case default break continue return new class struct enum interface public private protected static const void null true false this try catch finally throw import package using namespace extends implements abstract override virtual";
const KEYWORDS = {
  javascript: words("import export from as default const let var function return if else for while do switch case break continue new class extends super this typeof instanceof in of async await yield try catch finally throw delete void null undefined true false static get set"),
  python: words("import from as def return if elif else for while break continue class pass with try except finally raise in is not and or lambda yield async await None True False self global nonlocal assert del"),
  rust: words("use mod pub fn let mut const static struct enum trait impl for in if else match while loop return break continue self Self super crate as where async await move ref dyn unsafe true false type"),
  go: words("package import func return if else for range switch case default break continue go defer chan map struct interface type var const nil true false select"),
  bash: words("if then else elif fi for in do done while case esac function return exit local export set unset echo cd source true false"),
  css: words("important media supports keyframes import layer container"),
  sql: words("select from where join left right inner outer on and or not null insert into values update set delete create table index primary key references order by group having limit as distinct union all case when then else end alter drop SELECT FROM WHERE JOIN LEFT RIGHT INNER OUTER ON AND OR NOT NULL INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX PRIMARY KEY REFERENCES ORDER BY GROUP HAVING LIMIT AS DISTINCT UNION ALL CASE WHEN THEN ELSE END ALTER DROP"),
  yaml: words("true false null yes no"), toml: words("true false"), json: words("true false null"),
  csharp: words(`${C_LIKE} var string int bool async await get set readonly record sealed partial internal is as in out ref foreach where select from`),
  java: words(`${C_LIKE} final int long boolean double float instanceof super throws`),
  kotlin: words("fun val var class object interface if else when for while return import package null true false this super override private public internal data sealed suspend in is as by"),
  swift: words("func let var class struct enum protocol extension if else guard switch case default for in while return import nil true false self Self init private public internal static throws try await async some"),
  ruby: words("def end class module if elsif else unless while do return yield nil true false self require attr_accessor begin rescue ensure"),
  php: words(`${C_LIKE} function echo use foreach as fn match`), c: words(`${C_LIKE} int char long float double unsigned sizeof typedef extern`), cpp: words(`${C_LIKE} int char long float double auto template typename bool unsigned sizeof typedef constexpr`),
  lua: words("local function end if then else elseif for in do while return nil true false and or not require"),
};
KEYWORDS.typescript = new Set([...KEYWORDS.javascript, ...words("type interface enum implements readonly declare namespace keyof satisfies infer private public protected abstract string number boolean unknown never any")]);

const STRING = String.raw`"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?`;
const NUMBER = String.raw`\b(?:0x[\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)\b`;
const WORD = String.raw`[A-Za-z_$][\w$]*`;
const grammar = (comment, string = STRING) => new RegExp(`(?<comment>${comment})|(?<string>${string})|(?<number>${NUMBER})|(?<word>${WORD})`, "g");
const SLASHES = grammar(String.raw`\/\/.*|\/\*.*?(?:\*\/|$)|^\s*\*(?:\s.*|\/.*|$)`, `${STRING}|\`(?:\\\\.|[^\`\\\\])*\`?`);
const HASH = grammar(String.raw`(?<![\w$&])#.*`);
const DASHES = grammar(String.raw`--.*`);
const NO_COMMENT = grammar("(?!)");
const GRAMMARS = { python: HASH, bash: HASH, yaml: HASH, toml: HASH, ruby: HASH, sql: DASHES, lua: DASHES, json: NO_COMMENT };
const MARKUP = /(?<comment><!--.*?(?:-->|$))|(?<string>"[^"]*"|'[^']*')|(?<keyword><\/?[\w:.-]+|\/?>)|(?<property>[\w:@.-]+)(?==)/g;
const LONGEST_COLORED = 2000;

function markdownTokens(text) {
  if (/^#{1,6}\s/.test(text)) return [{ text, kind: "keyword" }];
  if (/^\s*>/.test(text)) return [{ text, kind: "comment" }];
  return matchTokens(text, /(?<string>`[^`]+`)|(?<keyword>\*\*[^*]+\*\*|^\s*(?:[-*+]|\d+\.)(?=\s))|(?<function>\]\([^)]*\))/g, () => null);
}

function matchTokens(text, pattern, kindOfWord) {
  const tokens = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    const [kind] = Object.entries(match.groups).find(([, value]) => value !== undefined);
    if (match.index > end) tokens.push({ text: text.slice(end, match.index), kind: null });
    end = match.index + match[0].length;
    tokens.push({ text: match[0], kind: kind === "word" ? kindOfWord(match[0], text.slice(end)) : kind });
  }
  if (end < text.length) tokens.push({ text: text.slice(end), kind: null });
  return joined(tokens);
}

/** Neighbours of one kind become one token: fewer elements to draw. */
function joined(tokens) {
  const result = [];
  for (const token of tokens) {
    if (token.text === "") continue;
    const last = result.at(-1);
    if (last && last.kind === token.kind) last.text += token.text;
    else result.push({ ...token });
  }
  return result;
}

const DECLARES_KEY = new Set(["json", "yaml", "toml", "css"]);

export function lineTokens(text, language) {
  if (language === null || text.length > LONGEST_COLORED) return text === "" ? [] : [{ text, kind: null }];
  if (language === "markdown") return markdownTokens(text);
  if (language === "html") return matchTokens(text, MARKUP, () => null);
  const keywords = KEYWORDS[language] ?? new Set();
  const tokens = matchTokens(text, GRAMMARS[language] ?? SLASHES, (word, rest) => {
    if (DECLARES_KEY.has(language) && /^\s*[:=]/.test(rest)) return "property";
    if (keywords.has(word)) return "keyword";
    if (/^\s*\(/.test(rest)) return "function";
    return /^[A-Z][a-z]/.test(word) ? "type" : null;
  });
  if (language !== "json") return tokens;
  return tokens.map((token, index) => (token.kind === "string" && /^\s*:/.test(tokens[index + 1]?.text ?? "") ? { ...token, kind: "property" } : token));
}

/** Where each row of `text` starts once wrapped at `columns` characters: after a space when one is near the end. */
export function rowStarts(text, columns) {
  const starts = [0];
  if (columns === Infinity) return starts;
  for (let start = 0; text.length - start > columns;) {
    const space = text.lastIndexOf(" ", start + columns - 1);
    start = space > start + columns / 2 ? space + 1 : start + columns;
    starts.push(start);
  }
  return starts;
}

/** Tokens as the rows rowStarts gives for their text. */
export function cutTokens(tokens, columns) {
  const starts = rowStarts(tokens.map(({ text }) => text).join(""), columns);
  const rows = starts.map(() => []);
  let at = 0;
  let row = 0;
  for (const token of tokens) {
    const end = at + token.text.length;
    while (at < end) {
      while (row + 1 < starts.length && starts[row + 1] <= at) row += 1;
      const stop = Math.min(end, starts[row + 1] ?? Infinity);
      rows[row].push({ ...token, text: token.text.slice(token.text.length - (end - at), token.text.length - (end - stop)) });
      at = stop;
    }
  }
  return rows;
}

/** Marks the characters in `ranges` ({ start, end, current }) so they can be drawn on a color of their own. */
export function markTokens(tokens, ranges) {
  if (ranges.length === 0) return tokens;
  const marked = [];
  let at = 0;
  for (const token of tokens) {
    const end = at + token.text.length;
    const cuts = [at, ...ranges.flatMap((range) => [range.start, range.end]).filter((cut) => cut > at && cut < end), end];
    for (let index = 0; index + 1 < cuts.length; index += 1) {
      const range = ranges.find(({ start, end: stop }) => start <= cuts[index] && stop >= cuts[index + 1]);
      marked.push({ text: token.text.slice(cuts[index] - at, cuts[index + 1] - at), kind: token.kind, mark: range ? (range.current ? "current" : "match") : null });
    }
    at = end;
  }
  return marked;
}

const TAB = "  ";
/** Tabs as spaces: the columns counted are then the columns drawn. */
export const withoutTabs = (text) => text.replaceAll("\t", TAB);
