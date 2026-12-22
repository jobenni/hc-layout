// Loaded in two engines started together, to replay their worst meeting: both see that no engine answers, one
// takes the socket, the other takes it from it, and only then does each look at what it has.
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const { chmod, readdir, unlink, writeFile } = fs;
const PATIENCE_MS = 10000;
const isSocket = (path) => String(path).endsWith(".sock");
const arrivedAt = async (step) => (await readdir(".")).filter((name) => name.startsWith(`${step}-`)).map((name) => Number(name.slice(step.length + 1)));
const arrive = (step) => writeFile(`${step}-${process.pid}`, "");

async function until(isThere) {
  const from = Date.now();
  while (!await isThere() && Date.now() - from < PATIENCE_MS) await new Promise((resolve) => { setTimeout(resolve, 5); });
}
const bothAt = (step) => until(async () => (await arrivedAt(step)).length === 2);

fs.unlink = async (path) => {
  if (isSocket(path)) {
    await arrive("checked");
    await bothAt("checked");
    const isSecond = process.pid === Math.max(...await arrivedAt("checked"));
    if (isSecond) await until(async () => (await arrivedAt("bound")).length === 1);
  }
  return unlink(path);
};
fs.chmod = async (path, mode) => {
  if (isSocket(path)) {
    await arrive("bound");
    await bothAt("bound");
  }
  return chmod(path, mode);
};
syncBuiltinESMExports();
