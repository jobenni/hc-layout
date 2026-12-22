// The MCP server Claude starts for a thread: it carries each call to the engine, with that thread's pass.
//   node mcp-server.js <engine socket> <pass file>
// It decides nothing: the engine knows whose pass it is and what that thread may do.

import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createInterface } from "node:readline";
import { SERVER_NAME, definitions } from "./definitions.js";

const [socketPath, passFile] = process.argv.slice(2);
const UNKNOWN_METHOD = -32601;
const calls = new Map();

const tools = definitions.map(({ name, writes, description, properties, required }) => ({
  name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations: { readOnlyHint: !writes },
}));

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

function askEngine(tool, input, signal) {
  return new Promise((resolve, reject) => {
    const outgoing = request({ socketPath, path: `/agent/${encodeURIComponent(tool)}`, method: "POST", signal, headers: { authorization: `Bearer ${readFileSync(passFile, "utf8")}` } }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("error", reject);
      response.on("end", () => { try { resolve(JSON.parse(body)); } catch (error) { reject(error); } });
    });
    outgoing.on("error", reject);
    outgoing.end(JSON.stringify(input));
  });
}

async function call(id, { name, arguments: input = {} }) {
  const stop = new AbortController();
  calls.set(id, stop);
  try {
    const { ok, result, error } = await askEngine(name, input, stop.signal);
    return { content: [{ type: "text", text: ok ? result : error }], ...(ok ? {} : { isError: true }) };
  } catch {
    return { content: [{ type: "text", text: "L'application n'a pas répondu." }], isError: true };
  } finally {
    calls.delete(id);
  }
}

const METHODS = {
  initialize: (_id, { protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: "1.0.0" } }),
  ping: () => ({}),
  "tools/list": () => ({ tools }),
  "tools/call": call,
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  const { id, method, params = {} } = JSON.parse(line);
  if (method === "notifications/cancelled") return calls.get(params.requestId)?.abort();
  if (id === undefined) return;
  if (!Object.hasOwn(METHODS, method)) return write({ id, error: { code: UNKNOWN_METHOD, message: `Unknown method: ${method}` } });
  write({ id, result: await METHODS[method](id, params) });
}).on("close", () => process.exit(0));
