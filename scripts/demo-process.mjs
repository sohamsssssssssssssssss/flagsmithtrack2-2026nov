import { spawnSync } from "node:child_process";

export function listeningPids(port) {
  const result = spawnSync("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 1 && !result.stderr.trim()) return [];
  if (result.status !== 0) throw new Error(`Could not check listeners on port ${port}`);
  return [...new Set(result.stdout.trim().split(/\s+/).filter((pid) => /^\d+$/.test(pid)))];
}
