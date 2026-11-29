// After merging a fix into demo: pull demo and restart only the shop, then print the commit it runs.
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { listeningPids } from "./demo-process.mjs";

const rootPath = fileURLToPath(new URL("../", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: rootPath, encoding: "utf8" }).trim();
const fail = (message) => { console.error(`STOPPED: ${message}`); process.exit(1); };

if (git("branch", "--show-current") !== "demo") fail("check out the demo branch first");
git("pull", "--ff-only", "origin", "demo");
const head = git("rev-parse", "HEAD");

for (const pid of listeningPids(4100)) {
  try { process.kill(Number(pid), "SIGTERM"); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
}
for (let i = 0; i < 20 && listeningPids(4100).length; i++) await delay(250);
if (listeningPids(4100).length) fail("the previous shop is still listening on :4100");

mkdirSync(new URL("../.blast/", import.meta.url), { recursive: true });
const log = openSync(new URL("../.blast/shop.log", import.meta.url), "a");
const shopStartedAt = Date.now();
try {
  spawn("pnpm", ["--filter", "@blast/shop-api", "dev"], { cwd: rootPath, detached: true, stdio: ["ignore", log, log] }).unref();
} finally {
  closeSync(log);
}

let running = null;
for (let i = 0; i < 60 && !running; i++) {
  await delay(1_000);
  running = await fetch("http://localhost:4100/api/version", { signal: AbortSignal.timeout(1_000) })
    .then((response) => response.json()).then((body) => body.sha).catch(() => null);
}
if (!running) fail("the shop did not come back on :4100");
console.log(`shop runs ${running.slice(0, 7)} (${execFileSync("git", ["log", "-1", "--format=%s", running], { cwd: rootPath, encoding: "utf8" }).trim()})`);
if (running !== head) fail(`shop runs ${running.slice(0, 7)} but demo is at ${head.slice(0, 7)}`);
console.log("shop matches demo");


// Use buckets that started after the restart so old traffic and version probes cannot pass the check.
async function checkoutArrived(timeout) {
  try {
    const response = await fetch("http://127.0.0.1:4000/api/metrics?window=30", { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) return false;
    const data = await response.json();
    return (data.by_route?.["/api/checkout"] ?? []).some(({ ts, requests }) => ts >= shopStartedAt && requests > 0);
  } catch {
    return false;
  }
}

const deadline = Date.now() + 15_000;
let flowing = false;
while (Date.now() < deadline) {
  if (await checkoutArrived(Math.min(1_000, Math.max(1, deadline - Date.now())))) {
    flowing = true;
    break;
  }
  await delay(Math.min(1_000, Math.max(0, deadline - Date.now())));
}
if (flowing) console.log("traffic flowing");
else console.warn("traffic NOT flowing — restart `pnpm traffic:demo`");
