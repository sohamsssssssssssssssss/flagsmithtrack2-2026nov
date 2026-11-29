# Blast Radius

> It maps every flag in your code. When your app breaks, it finds the flag that did it, turns it off, and writes the fix. You approve.

Solo entry for **Toggle Wars**, the WeMakeDevs × Flagsmith Experimentation Hackathon, **Track 02: AI Agents and Feature Flags**. Built with coding agents.

A checkout error spike tells you what broke. It rarely tells you which flag caused it.\
Blast Radius connects flag changes, evaluated flag state, and stack traces to rank likely culprits.\
An operator approves the kill switch, reviews the proposed code fix, and controls how the flag comes back.

## What it does

1. **Map.** [The mapper](packages/mapper) traces supported JavaScript and TypeScript flag checks to files, functions, guards, and HTTP routes.
2. **Detect and rank.** The [agent](apps/agent) polls Flagsmith for changes and watches request and error telemetry for spikes. It compares flag-on and flag-off error rates on the failing route with a one-sided Fisher exact test for sparse counts or a two-proportion z-test for larger counts. Stack overlap and change recency also inform the ranking.
3. **Disable and verify.** On approval, the agent turns the flag off in the environment default and all overrides, reads back the Flagsmith state, then watches the route to verify recovery.
4. **Patch.** On approval, a free Groq model (`qwen/qwen3.8-27b`) proposes a small diff against mapped source. The agent applies it in an isolated Git worktree, builds the monorepo, runs the full test suite, and replays the saved failing checkout with the flag forced on. Successful validation opens a PR against `demo` for human review.
5. **Roll out.** After a human merges the fix and the shop is running the expected revision, each approved stage advances exposure from 10% to 50% to 100%. Every stage has a hold and a telemetry health gate. An unhealthy stage pauses the rollout and can propose a rollback for approval.

## How Flagsmith is used

- **Evaluation.** The shop API uses `flagsmith-nodejs` with server-side local evaluation. It sends the flags actually evaluated on each request into per-flag request and error telemetry.
- **Control.** The watcher and write paths use the authenticated Flagsmith management API. The kill switch updates the environment default and segment overrides, then reads them back. The 10% and 50% stages use an identity-based `PERCENTAGE_SPLIT` segment override. At 100%, the agent enables the environment default and removes the rollout override.

## Safety and limits

- The demo runs in Flagsmith **Development**. Live flag writes and fix publication require human approval. Decisions, writes, and verification outcomes go to `.blast/audit.jsonl`.
- Rollout approvals expire after **30 minutes**. Kill-switch and fix approvals expire after **10 minutes**. The agent rechecks live flag state before acting and pauses rollout when telemetry is unhealthy or insufficient.
- Fix PRs target `demo`. The agent never merges them. The patch must stay within mapped shop source and pass the sandboxed build, full tests, and saved-request replay.
- Traffic is **SIMULATED** and labeled in code, the dashboard, and logs. The demo app is a small shop with a deliberately broken checkout revision. The free model can fail. In that case the UI reports **No safe fix found** and **Retry fix** queues a fresh proposal for approval.

## Verified live demo

The live demo detected `new_checkout` in **1 second**, with **47.6–53.6%** errors flag-on versus **0.0%** flag-off. Flagsmith confirmed the kill switch. In the successful fix run, the first LLM attempt passed the build, all **90 tests**, and the saved checkout replay, then opened PR #4 against `demo`.

| Rollout | Flag-on errors / requests | Flag-off errors / requests | Gate |
| --- | ---: | ---: | --- |
| 10% | 0 / 76 | 0 / 614 | Passed |
| 50% | 0 / 362 | 0 / 356 | Passed |
| 100% | 0 / 718 | 0 / 356 | Passed |

The 100% gate uses the 50% hold's flag-off cohort as its control.

## Quickstart

Use **macOS** for the full fixer flow (`sandbox-exec`), **Node.js 24**, **pnpm 12.18.0**, Git, an authenticated GitHub CLI for PR creation, a Flagsmith Development environment, and a Groq account.

```sh
pnpm install
cp .env.example .env
```

Fill in `.env` for your local checkout. For a new Flagsmith project, set its project ID and run `pnpm seed` to write the demo flag and segment IDs to `config/flags.json`. Run `pnpm llm-check` to check the model connection.

| Variable | Purpose |
| --- | --- |
| `FLAGSMITH_ADMIN_KEY` | Flagsmith management API credential |
| `FLAGSMITH_PROJECT_ID` | Demo Flagsmith project |
| `FLAGSMITH_ENV_KEY` | Optional environment key for management lookup |
| `FLAGSMITH_SERVER_KEY` | Server-side SDK key for local evaluation |
| `LLM_API_KEY` | LLM provider credential |
| `LLM_BASE_URL` | OpenAI-compatible LLM API endpoint |
| `LLM_MODEL` | Model used by the fixer |
| `GITHUB_REPO` | Repository that receives the fix PR |
| `FIX_PR_BASE` | Fix PR target branch |

1. **Reset a recorded take only when needed.** With the agent stopped, run `node scripts/demo-prepare.mjs` from a clean, dedicated demo checkout configured for the seeded project and the `demo-start` tag. The script asks for confirmation before force-pushing the demo branch, closing prior fix PRs, and clearing runtime state.
2. **Start the services.** Run `pnpm demo:up`. Open the [dashboard](http://localhost:5173) and [storefront](http://localhost:5174). The agent listens on `4000` and the shop API on `4100`.
3. **Start traffic and trigger the incident.** In another terminal, run `pnpm traffic:demo` and allow at least 60 seconds of baseline traffic. On the intentionally broken demo revision, run `node scripts/demo-break.mjs` and confirm to enable `new_checkout` for the beta cohort. The script changes flag state only.
4. **Recover and roll out.** Review the evidence and approve the kill switch and fix proposal in the dashboard. After reviewing and merging the fix PR into `demo`, run `node scripts/demo-restart-shop.mjs` from that branch to pull the fix, restart the shop API, and verify its revision. Start the rollout and approve each stage in the dashboard.

## Architecture

```text
JS/TS source -> flag mapper ----------------------+
                                                  v
Simulated traffic -> shop API -> telemetry ----> agent <-> dashboard / human approvals
                        ^                         |
                        |                         +-> isolated worktree: build, tests, replay
                        |                         |                     |
                        +-- Flagsmith SDK         |                     +-> GitHub PR (demo)
                                                  +-> Flagsmith management API
```

- [`apps/agent`](apps/agent) — detection, evidence, approvals, recovery, fixes, and rollout
- [`apps/dashboard`](apps/dashboard) — flag map, incident evidence, approval controls, and audit
- [`apps/demo-shop`](apps/demo-shop) and [`apps/traffic`](apps/traffic) — demo shop and simulated requests
- [`packages/mapper`](packages/mapper) and [`packages/shared`](packages/shared) — source mapping, schemas, and shared types
- [`scripts`](scripts) — setup, demo controls, and LLM connectivity check

Build with `pnpm build`. Run the full suite with `pnpm test`.
