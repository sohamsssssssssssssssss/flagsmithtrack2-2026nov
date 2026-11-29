// Resets the whole demo so one take can start from a known state. Asks y/N before anything changes.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import { listeningPids } from "./demo-process.mjs";
import { fixWorktreePaths } from "./demo-worktrees.mjs";

const root = new URL("../", import.meta.url);
const rootPath = fileURLToPath(root);
const git = (...args) => execFileSync("git", args, { cwd: rootPath, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const fail = (message) => { console.error(`STOPPED: ${message}`); process.exit(1); };

const agentPids = listeningPids(4000);
if (agentPids.length) {
  fail(`port :4000 is listening (PID ${agentPids.join(", ")}). Run: kill -TERM ${agentPids.join(" ")}`);
}
if (git("status", "--porcelain")) fail("working tree has uncommitted changes; commit or stash them first");
try { git("rev-parse", "-q", "--verify", "refs/tags/demo-start"); } catch { fail("tag demo-start is missing; create it on the buggy demo commit first"); }

const plan = [
  "hard-reset local demo to demo-start and force-push origin/demo",
  "close open blast/fix-* PRs and remove their branches and worktrees",
  "reset new_checkout OFF everywhere (verified) and ensure the beta_cohort override exists",
  "clear .blast runtime db and sandboxes (keeps flagmap.json and identities.json)",
];
console.log("Demo prepare plan:\n  - " + plan.join("\n  - "));
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question("Apply this plan? [y/N] ").finally(() => rl.close());
if (answer.trim().toLowerCase() !== "y") fail("cancelled");

// 1. Branch and remote.
git("fetch", "origin", "--quiet");
git("checkout", "-q", "-B", "demo", "demo-start");
git("reset", "-q", "--hard", "demo-start");
git("push", "-q", "--force", "origin", "demo");
console.log(`demo at ${git("rev-parse", "--short", "HEAD")} (demo-start), pushed`);

// 2. Fix PRs and their branches from earlier takes.
const gh = (...args) => execFileSync("gh", args, { cwd: rootPath, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const fixPRs = () => JSON.parse(gh("pr", "list", "--state", "open", "--limit", "1000", "--json", "number,headRefName"))
  .filter((pr) => pr.headRefName.startsWith("blast/fix-")).map((pr) => String(pr.number));
const remoteRefs = () => git("ls-remote", "--heads", "origin", "blast/fix-*")
  .split("\n").filter(Boolean).map((line) => line.split("\t")[1]);
const worktrees = () => fixWorktreePaths(git("worktree", "list", "--porcelain", "-z"));
const localBranches = () => git("for-each-ref", "--format=%(refname:short)", "refs/heads/blast/fix-*").split("\n").filter(Boolean);

function cleanup(kind, list, remove) {
  const items = list();
  if (!items.length) console.log(`no ${kind} to clean up; skipping`);
  for (const item of items) {
    try {
      remove(item);
      console.log(`cleaned up ${kind}: ${item}`);
    } catch (error) {
      if (list().includes(item)) throw error;
      console.log(`${kind} already gone; skipping: ${item}`);
    }
  }
}

cleanup("fix PRs", fixPRs, (number) => gh("pr", "close", number, "--comment", "Closed by demo-prepare"));
cleanup("remote fix branches", remoteRefs, (ref) => git("push", "-q", "origin", "--delete", ref));
cleanup("fix worktrees", worktrees, (path) => git("worktree", "remove", "--force", "--", path));
git("worktree", "prune");
cleanup("local fix branches", localBranches, (branch) => git("branch", "-D", "--", branch));

// 3. Flag state: reset runs its own verified confirmation.
const reset = spawnSync(process.execPath, [fileURLToPath(new URL("./demo-reset.mjs", import.meta.url))], { stdio: "inherit", cwd: rootPath });
if (reset.status !== 0) fail("demo-reset did not complete; flag state is not verified");
const [{ FlagsmithClient }, { loadConfig }] = await Promise.all([
  tsImport("../apps/agent/src/flagsmith.ts", import.meta.url),
  tsImport("../apps/agent/src/config.ts", import.meta.url),
]);
const cfg = loadConfig();
const { features, segments } = JSON.parse(readFileSync(new URL("../config/flags.json", import.meta.url), "utf8"));
const client = new FlagsmithClient(cfg);
let state = await client.getState(features.new_checkout);
if (state.enabled || state.overrides.some((o) => o.enabled)) fail("new_checkout is still on after reset");
if (!state.overrides.some((o) => o.segment_id === segments.beta_cohort)) {
  const after = await client.setSegmentOverrideEnabled(features.new_checkout, segments.beta_cohort, false);
  if (!after.ok) fail("could not recreate the beta_cohort override");
  state = after.after;
  console.log("recreated the disabled beta_cohort override");
}

// 4. Runtime data. Flagmap and identities stay.
const blast = fileURLToPath(new URL("../.blast/", import.meta.url));
for (const name of ["db.sqlite", "db.sqlite-wal", "db.sqlite-shm"]) rmSync(blast + name, { force: true });
rmSync(blast + "sandboxes", { recursive: true, force: true });
for (const name of existsSync(blast) ? readdirSync(blast) : []) {
  if (name.startsWith("fixer-validation-")) rmSync(blast + name, { recursive: true, force: true });
}

console.log("ready for take");
