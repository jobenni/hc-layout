// The MCP servers' page: how a server looks, and what the form means. No host call here.

/** @typedef {import("../engine/protocol/mcp.d.ts").McpServer} McpServer */

export const SERVER_STATES = {
  connected: { label: "Connecté", tone: "success" }, pending: { label: "Démarre encore", tone: "info" }, failed: { label: "En échec", tone: "error" },
  "needs-sign-in": { label: "Connexion à faire", tone: "warning" }, disabled: { label: "Coupé", tone: "muted" }, unapproved: { label: "Jamais approuvé", tone: "warning" },
};
export const SCOPES = [{ id: "local", label: "Moi, dans ce projet" }, { id: "user", label: "Moi, dans tous mes projets" }, { id: "project", label: "Le dépôt, pour toute l'équipe" }];
export const SCOPE_WORDS = { local: "pour toi, ici", user: "dans tous tes projets", project: "partagé par le dépôt", other: "apporté par un plugin ou ton organisation" };
export const TRANSPORTS = [{ id: "stdio", label: "Une commande" }, { id: "http", label: "Une adresse" }, { id: "sse", label: "Une adresse (SSE)" }];

const ORDER = ["needs-sign-in", "failed", "unapproved", "pending", "connected", "disabled"];
export const inOrder = (servers) => servers.toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name, "fr"));

/** A command line as its words; quotes hold one together. Null when a quote stays open. */
export function commandParts(line) {
  const words = [];
  let word = null;
  let quote = null;
  for (const character of line) {
    if (quote) { if (character === quote) quote = null; else word += character; }
    else if (character === '"' || character === "'") { quote = character; word ??= ""; }
    else if (/\s/.test(character)) { if (word !== null) words.push(word); word = null; }
    else word = (word ?? "") + character;
  }
  if (quote) return null;
  return word === null ? words : [...words, word];
}

/** « NOM=valeur » a line; null when a line is something else. */
export function namedValues(text) {
  const values = {};
  for (const line of text.split("\n").map((one) => one.trim()).filter(Boolean)) {
    const [, name, value] = /^([A-Za-z][\w-]*)\s*[=:]\s*(.*)$/.exec(line) ?? [];
    if (name === undefined) return null;
    values[name] = value;
  }
  return values;
}

/** The names a server has, ready to be filled: their values never leave the engine. */
export const emptyValues = ({ transport, env, headers }) => (transport === "stdio" ? env : headers).map((name) => `${name}=`).join("\n");

/** The form as mcp.add and mcp.change take it, or { problem } to show. `kept`: the names whose value stays when left empty. */
export function serverOfForm({ name, transport, target, values, scope, kept = [] }) {
  if (!/^[\w-]{1,64}$/.test(name.trim())) return { problem: "Un nom en lettres, chiffres, tirets ou soulignés." };
  const named = namedValues(values);
  if (named === null) return { problem: "Une valeur par ligne, comme NOM=valeur." };
  for (const one of kept) if (named[one] === "") named[one] = null;
  const hasValues = Object.keys(named).length > 0;
  if (transport !== "stdio") {
    if (!/^https?:\/\/\S+$/.test(target.trim())) return { problem: "Une adresse qui commence par https://." };
    return { name: name.trim(), scope, server: { transport, url: target.trim(), ...(hasValues ? { headers: named } : {}) } };
  }
  const parts = commandParts(target.trim());
  if (parts === null) return { problem: "Un guillemet n'est pas fermé dans la commande." };
  if (parts.length === 0) return { problem: "Quelle commande lance ce serveur ?" };
  return { name: name.trim(), scope, server: { transport, command: parts[0], ...(parts.length > 1 ? { args: parts.slice(1) } : {}), ...(hasValues ? { env: named } : {}) } };
}
