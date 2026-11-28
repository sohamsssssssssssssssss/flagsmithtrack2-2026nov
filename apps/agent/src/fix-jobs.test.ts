import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { openDb } from "./db.js";
import { buildFixJobs } from "./fix-jobs.js";
import { committedSource, fixBase } from "./fix-worktree.js";
import { FlagsmithClient } from "./flagsmith.js";
import { buildIncidents } from "./incidents.js";
import { buildProposals, snapshotHash } from "./proposals.js";
import { buildServer } from "./server.js";

vi.mock("./fix-worktree.js", () => ({ fixBase: vi.fn(), committedSource: vi.fn(), fixWorktree: vi.fn() }));

function fixture() {
  const db = openDb(":memory:");
  const bus = new EventEmitter();
  const log = vi.fn();
  const state = { enabled: false, value: null, overrides: [] };
  const client = new FlagsmithClient({ apiUrl: "https://example.test", adminKey: "mock", projectId: 1, envName: "demo" });
  const readState = vi.spyOn(client, "getState").mockResolvedValue(state);
  const proposals = buildProposals(db, client, "demo", bus, log);
  const incidents = buildIncidents(db, proposals, bus, log);
  const payload = { flag: "new_checkout", feature_id: 1, base: "old", error_id: 12 };
  const hash = createHash("sha256").update(JSON.stringify([snapshotHash(1, 1, state), payload.base, payload.error_id])).digest("hex");
  db.prepare("INSERT INTO incidents(id,status,opened_ts) VALUES (1,'closed',0)").run();
  db.prepare(`INSERT INTO proposals(id,incident_id,kind,payload_json,snapshot_hash,created_ts,expires_ts,status)
    VALUES (2,1,'fix_pr',?,?,0,1,'failed')`).run(JSON.stringify(payload), hash);
  db.prepare("INSERT INTO fix_jobs(proposal_id,status,reason,steps_json) VALUES (2,'no_safe_fix',?,?)").run(
    "\u001b[31mTests failed\u001b[0m", JSON.stringify([{ name: "Tests", reason: "\u001b[31mFailure\u001b[0m" }]));
  vi.mocked(fixBase).mockReset().mockResolvedValue("current");
  vi.mocked(committedSource).mockReset().mockResolvedValue("same mapped source");
  const fixes = buildFixJobs(db, client, {
    get: () => ({ sha: "current", generated_at: "", nodes: [], edges: [],
      flags: { new_checkout: { files: ["apps/demo-shop/api/src/checkout/applyDiscount.ts"], hits: [], routes: [] } } }),
    refresh: vi.fn(),
  }, bus, log);
  const app = buildServer(db, bus, { incidents, proposals, fixes });
  const retry = (actor: string) => app.inject({ method: "POST", url: "/api/incidents/1/fix/retry", payload: { actor } });
  return { db, app, log, fixes, retry, readState };
}

it("requeues the saved incident on the current commit for fresh approval and preserves the failed job", async () => {
  const f = fixture();
  try {
    expect(f.fixes.get(1)).toMatchObject({ reason: "Tests failed", steps: [{ reason: "Failure" }] });
    expect((await f.retry(" ")).statusCode).toBe(400);
    const responses = await Promise.all([f.retry(" Operator "), f.retry(" Operator ")]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect(f.fixes.get(1)).toMatchObject({ id: 3, proposal_status: "pending", status: "pending" });
    expect(f.db.prepare("SELECT status FROM fix_jobs WHERE proposal_id=2").get()).toEqual({ status: "no_safe_fix" });
    expect(f.db.prepare("SELECT json_extract(payload_json,'$.base') AS base FROM proposals WHERE id=3").get())
      .toEqual({ base: "current" });
    expect(f.log).toHaveBeenCalledWith("fix_retry_requested", expect.objectContaining({ actor: "Operator" }));
    expect(vi.mocked(committedSource).mock.calls.map((call) => call[1])).toContain("old");
  } finally { await f.app.close(); f.db.close(); }
});

it("refuses to retry after the mapped source or flag state changes", async () => {
  const f = fixture();
  try {
    vi.mocked(committedSource).mockResolvedValueOnce("different");
    const source = await f.retry("Operator");
    expect(source.statusCode).toBe(409);
    expect(source.json().message).toContain("Mapped source changed");
    f.readState.mockResolvedValueOnce({ enabled: true, value: null, overrides: [] });
    const flag = await f.retry("Operator");
    expect(flag.statusCode).toBe(409);
    expect(flag.json().message).toContain("Flag state changed");
    expect(f.fixes.get(1)?.id).toBe(2);
  } finally { await f.app.close(); f.db.close(); }
});
