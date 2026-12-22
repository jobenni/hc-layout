// The pull request of a branch: asked and opened with its project's own account, and never forgotten because
// GitHub did not answer. Real engine and git, scripts in place of gh and mise.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineUnderTest } from "./engine-harness.js";

const engine = new EngineUnderTest();
const bin = join(engine.root, "bin");
const [log, answer] = [join(engine.root, "gh.log"), join(engine.root, "gh.sh")];
const answers = (script) => writeFileSync(answer, script);
const pull = JSON.stringify({ number: 7, title: "t", url: "https://github.com/essai/depot/pull/7", state: "OPEN", isDraft: false, statusCheckRollup: [] });
const status = () => engine.rpc("git.status", { folder: engine.repository });
/** What was asked lately is not asked again: anything pushed forgets it. */
const askAgain = () => engine.rpc("git.push", { folder: engine.repository });
const settledStatus = async () => { await askAgain(); return (await status()).pullRequest; };

before(async () => {
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$1 $2 \${GH_TOKEN:-compte-de-gh}" >> ${log}\n. ${answer}\n`, { mode: 0o755 });
  writeFileSync(join(bin, "mise"), "#!/bin/sh\necho '{\"GH_TOKEN\":\"jeton-du-projet\"}'\n", { mode: 0o755 });
  const origin = join(engine.root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", origin]);
  engine.git("remote", "add", "origin", "https://github.com/essai/depot.git");
  engine.git("config", `url.${origin}.pushInsteadOf`, "https://github.com/essai/depot.git");
  engine.git("checkout", "-qb", "sujet");
  answers(`echo '${pull}'`);
  await engine.start({ PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: "jeton-du-moteur" });
  await engine.rpc("project.add", { folder: engine.repository });
});
after(() => engine.end());

test("reading and opening a pull request use the project's account, not the engine's", async () => {
  assert.equal((await status()).pullRequest.number, 7);
  answers("cat > /dev/null; echo https://github.com/essai/depot/pull/8");
  assert.deepEqual(await engine.rpc("git.createPullRequest", { folder: engine.repository, title: "t", body: "b", draft: false }), { url: "https://github.com/essai/depot/pull/8" });
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["pr view jeton-du-projet", "pr create jeton-du-projet"]);
});

test("only a GitHub that says there is none makes a known pull request go", async () => {
  answers(`echo '${pull}'`);
  assert.equal((await settledStatus()).number, 7);
  for (const failure of ["error connecting to api.github.com", "HTTP 401: Bad credentials", "API rate limit exceeded"]) {
    answers(`echo '${failure}' >&2; exit 1`);
    assert.equal((await settledStatus())?.number, 7, failure);
  }
  assert.match(readFileSync(join(engine.state, "pull-requests.json"), "utf8"), /"number":7/);
  answers("echo 'no pull requests found for branch \"sujet\"' >&2; exit 1");
  assert.equal(await settledStatus(), null);
});
