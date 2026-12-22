// What the Délégations section draws under `herdr-app check`, where nothing is delegated: one
// delegation in every state (running, running on a machine away, queued, done, failed with a code,
// failed before running, cancelled), as shared("benni.cockpit.delegations") holds them.

const MINUTE = 60000;

export function delegationsSample(now) {
  const at = (minutesAgo) => new Date(now - minutesAgo * MINUTE).toISOString();
  const delegation = (id, status, machine, command, fields = {}) => ({
    id, status, machine, command, branch: "feat/refonte-parseur", upstream: { remote: "origin", branch: "feat/refonte-parseur" },
    from: { session: "s-t1", terminal: "t1" }, repo: "/Users/x/Code/hc-layout", folder: "/Users/x/Code/hc-layout", prefix: "",
    exitCode: null, output: "", error: "", terminal: null, notified: false,
    createdAt: at(200), startedAt: null, finishedAt: null, ...fields,
  });
  return {
    "": {
      delegations: [
        delegation("check-running", "running", "eve", "npm test -- --runInBand", { startedAt: at(3), terminal: "eve/t40", output: "> hc-layout@ test\n> node --test\n\n✔ a third delegation stays queued (8ms)\n" }),
        delegation("check-away", "running", "wsl", "cargo build --release", { startedAt: at(9), terminal: "wsl/t41" }),
        delegation("check-queued", "queued", "eve", "dotnet build", { createdAt: at(1) }),
        delegation("check-done", "done", "eve", "dotnet test", { exitCode: 0, startedAt: at(20), finishedAt: at(12), notified: true }),
        delegation("check-failed", "failed", "eve", "make e2e", { exitCode: 2, startedAt: at(70), finishedAt: at(60), notified: true, output: "Running 12 tests\n  11 passed\n  1 failed: login › rejects a wrong password\n" }),
        delegation("check-unknown", "failed", "nas", "npm ci", { finishedAt: at(30), notified: true, error: "« nas » n'est pas une machine de Herdr (Réglages › Machines)." }),
        delegation("check-cancelled", "cancelled", "eve", "pytest -k slow", { startedAt: at(130), finishedAt: at(120), notified: true }),
      ],
    },
  };
}
