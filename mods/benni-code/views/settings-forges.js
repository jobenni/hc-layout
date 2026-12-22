// The accounts this Mac uses on GitHub and Azure DevOps, asked again on demand, and the repositories read with them.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec } from "herdr";
import { badge, button, notice, skeletonLine } from "../ui/controls.js";
import { plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { githubAccounts } from "./settings-model.js";
import { note, settingsGroup } from "./settings-page.js";
import { emailLine } from "./usage-limits.js";

const missing = { problem: "Le programme n'est pas installé sur ce Mac.", accounts: [] };

async function askGithub() {
  const told = await exec("gh", ["auth", "status"], { timeout: 20000 }).catch(() => null);
  if (told === null) return missing;
  const accounts = githubAccounts(`${told.stdout}\n${told.stderr}`);
  return { accounts, problem: accounts.length === 0 ? "Aucun compte connecté. Dans un terminal : gh auth login." : null };
}

async function askAzure() {
  const told = await exec("az", ["account", "show", "--query", "user.name", "-o", "tsv"], { timeout: 30000 }).catch(() => null);
  if (told === null) return missing;
  const name = told.stdout.trim();
  return name ? { accounts: [{ name, host: "dev.azure.com", isActive: true, isValid: true }], problem: null } : { accounts: [], problem: "Aucun compte connecté. Dans un terminal : az login." };
}

export class ForgeAccounts {
  constructor(engine) {
    this.engine = engine;
    this.answers = null;
    this.isAsking = false;
  }

  load(cx, { refresh = false } = {}) {
    if (this.isAsking) return;
    this.isAsking = true;
    cx.notify();
    cx.spawn(async (cx) => {
      if (refresh) await this.engine.rpc("forge.refresh").catch(() => {});
      const [github, azure, read] = await Promise.all([askGithub(), askAzure(), this.engine.rpc("forge.repositories").catch((error) => ({ repositories: [], problems: [{ message: error.message, repository: "" }] }))]);
      this.answers = { github, azure, read };
      this.isAsking = false;
      cx.notify();
    });
  }

  host(id, title, glyph, { accounts, problem }, shownEmails, t) {
    const count = this.answers.read.repositories.filter(({ host }) => host === id).length;
    return v_flex().id(`forge-${id}`).w_full().px(16).py(14).gap(8)
      .child(h_flex().gap(8).items_center().child(icon(glyph, 15, t.muted)).child(div().flex_1().font_medium().child(title)).child(note(plural(count, "dépôt lu", "dépôts lus"), t)))
      .children(accounts.map((account) => h_flex().gap(8).items_center().child(account.name.includes("@") ? emailLine(account.name, shownEmails, t) : div().min_w(0).truncate().child(account.name)).child(note(account.host, t))
        .when(!account.isValid, (el) => el.child(badge("À reconnecter", t.error))).when(account.isValid && account.isActive, (el) => el.child(badge("Utilisé", t.success)))))
      .when(problem !== null, (el) => el.child(note(problem ?? "", t)));
  }

  /** `shownEmails`: the addresses the person chose to see whole. */
  render(shownEmails, t) {
    const { answers } = this;
    const action = button("forges-check", this.isAsking ? "Vérification…" : "Vérifier de nouveau", "outline", t, (cx) => this.load(cx, { refresh: true }), { icon: "refresh-cw", disabled: this.isAsking });
    const rows = answers ? [this.host("github", "GitHub", "git-pull-request", answers.github, shownEmails, t), this.host("azure", "Azure DevOps", "git-branch", answers.azure, shownEmails, t)] : [div().p(16).child(skeletonLine(240, t))];
    const problems = answers?.read.problems ?? [];
    return v_flex().w_full().gap(12)
      .child(settingsGroup("forges", "Comptes de forge", t, { description: "Ceux de gh et d'az : l'app s'en sert, et n'en garde aucun mot de passe.", action, rows }))
      .children(problems.slice(0, 6).map((problem, index) => notice(`forge-problem-${index}`, `${problem.repository} ${problem.message}`.trim(), "warning", t)));
  }
}
