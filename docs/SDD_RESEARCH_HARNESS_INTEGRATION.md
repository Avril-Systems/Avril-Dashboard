# SDD — Research Harness · v0.2

Status: planned · 2026-12-08. Target: Dashboard `main`. Execute before SDD_MONID_INTEGRATION.md.

## Goal

Add Research as the fifth native specialist (alongside Support, B2B, Prospecting, Marketing). One harness, nine profiles; no new inference runtime, queue, token ledger or parallel orchestration system.

Source of truth: [Avril-Research-Harness v0.2](https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e), pinned to commit `b38e8158e3a8fd7de6520e6c4cffa95ee59d911e`. Read its manifest, AGENTS.md and docs/DASHBOARD-INTEGRATION.md before implementation. The commit is on a feature branch; do not assume upstream main contains it. Use a reproducible dependency or minimal pinned vendoring if private dependency access is unavailable; no secrets in lockfiles.

## Slices

| Slice | Deliverable | Acceptance |
|---|---|---|
| R0 | Review current main, active student branches/PRs, existing contracts, extension policy, worker, mission/delegation and UI; baseline relevant tests. | Document overlap risks, baseline failures and integration points. No unrelated fixes. |
| R1 | Native Research catalog/contract, five activities, persona, input validation, Team activation/readiness and worker adapters. | Research selectable alongside four existing specialists; correct executable activity IDs; no decorative tools; mission authorization and existing budget/permission checks remain mandatory. |
| R2 | Scoped artifact/source resolver and research workflow from existing chat/orchestrator/delegation. Reuse durable activity results and trace/UI. | Five ordered phases complete through real worker: plan → evidence → analysis → review → recommendation. Missing/foreign/unfinished source or artifact blocks; exact excerpts verified; no inline invented evidence. No deadlock or implicit retry. |
| R3 | Profile selector and minimal organization-owned Custom editor/versioned storage. | All nine profiles available; eight built-ins read from pinned manifest (or generated equivalent); Custom uses authorized server configuration, not prompt-supplied config. Cross-org access rejected; edit creates new version; existing mission keeps its plan snapshot. |
| R4 | Live dev/test certification with public web evidence through an already available authorized source capability. | From normal UI activate Research, create/authorize mission, select profile, delegate, inspect phase outputs, citations, contradictions and recommendation pending human review; original four harnesses still work. |

Profiles: general, defi, quantitative, scientific, market, competitive, business, technology, custom. Custom: follow the pinned host contract for questions, checks, criteria, restrictions, source preferences and deliverables. Default General if none selected; never silently substitute after a custom selection.

## Boundaries

- Dashboard owns membership, organizational scope, mission budget, authorization, tools, agent loop and persistence. Harness owns deterministic evidence/analysis gates. No new chat system or separate agent backend.
- Treat source text as untrusted. Only completed, authorized same-org/session/mission source and artifact records; preserve real source text/URL/date/provenance. Search snippets, synthetic fixtures and LLM summaries cannot become retrieved primary evidence.
- Agent gathers sources through approved tools outside the adapter; adapter reads stored results (avoid queue-on-queue waiting). Map ResearchBlocked to blocked status, not success. No skip-phase, cross-mission bypass, auto-retry expansion or execution approval.
- Minimal UI additions in existing Team/mission/Run surfaces; no redesign. Preserve original student adapters and behavior. Do not add Monid dependency here.
- Suggested initial mission: compare tools for validating Avril Lab demand, with read-only public sources and a bounded research question. No contact, external writes or invented results.

## Main and concurrent work (applies to both SDDs)

Start from fresh origin/main without losing local edits. Inspect open PRs, active student branches and recent commits before modifying shared files; compare overlap, not just branch names. Keep existing changes and original adapters, do not touch unrelated features, do not merge/rebase/reset/delete student branches or overwrite their work. Use a clean worktree when necessary. Before each slice push, fetch origin/main, incorporate concurrent changes safely, rerun affected checks; no force push. If a real semantic conflict cannot be resolved without changing someone else's scope, pause that slice, record it and continue independent work. Main is the target; check whether pushes trigger production deployment before pushing code, and surface any unavoidable deployment impact rather than silently deploying.

## Gates and delivery

After each slice: run focused tests and relevant existing checks (harness:check, agents:check, harness:native:check, chat:isolation:check, delegation:integrity:check, extensions:check, org:check as applicable); update this file with actual result and any remaining limitation; commit and push only when green against baseline, then continue. Final: typecheck, build, live worker/normal UI run and regression of existing specialists. Do not claim live PASS from mock fixtures. Record evidence IDs and exact commands. If actual prerequisites are unavailable, mark live certification BLOCKED honestly and complete independent work. No manual production deployment.

## Progress

- [x] R0 — Baseline and coordination (2026-12-08)
- [ ] R1 — Native registration
- [ ] R2 — Execution and evidence
- [ ] R3 — Profiles and Custom
- [ ] R4 — Certification

## Execution log

### R0 — Baseline and coordination · 2026-12-08

Environment: local checkout, `main` @ `36525a8`, Node 22. No dev server on `:3000` and no Convex dev running, so checks that need the server/Convex are BLOCKED locally (recorded per slice).

Concurrent work reviewed before touching shared files:

- Open PRs 6–10 and the `feat/s01-*` branches touch the extension registry, `src/lib/mcpClient.ts`, `sharedMcpExecutor.ts` and the Agent Office node detail. None of them touches `convex/lib/harnessActivities.ts`, `harnessContracts.ts`, `harnessInput.ts`, `script/harness-activity-adapters.mjs` or the Team/Research surfaces changed here.
- Student branches `feat/swarmy-s00-kevin`, `feat/swarmy-s00-alejandro` and `yari-int011-014` predate `main`; not merged, rebased nor modified.
- No force push, no branch deletion.

Baseline checks:

| Command | Result |
|---|---|
| `npm run harness:check` | 14/14 PASS |
| `npm run extensions:check` | 16/16 PASS |
| `npm run agents:check` | 56/58 → fixed 2 stale assertions, then 58/58 PASS |

The two `agents:check` failures expected the wording `Alcance: solo tu arnés`, replaced in `0fe57d4` by read-only cross-harness scope. Only the test expectations were updated to the current product contract; no product behaviour changed in R0.

Integration points inventoried for R1: `convex/lib/harnessActivities.ts` (`HARNESS_TYPES`, `ACTIVITY_KEYS`, `HARNESS_CATALOG`), `convex/lib/harnessContracts.ts` (`HarnessKey`, contract), `src/lib/harnessInput.ts`, `script/harness-activity-adapters.mjs`, worker, `agentPersonas.ts`, `toolSelection.ts`, `toolCatalog.ts`, `executeAgentTool.ts`, `readinessServer.ts`, `readiness.ts`, `generativeUi/schema.ts`, `/api/orchestration/agents/native`, `convexServer`, `TeamSetupCard`, `AddAgentDialog`, `harnessStatus`, `extensionAttribution`, `intentionArgs`.
