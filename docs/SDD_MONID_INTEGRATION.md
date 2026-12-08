# SDD — Monid capability

Status: planned · 2026-12-08. Target: Dashboard `main`. Execute after SDD_RESEARCH_HARNESS_INTEGRATION.md.

## Goal

Make Monid an assignable, read-only data capability for Research, Marketing and Prospecting; optionally other authorized agents later. It is not a new harness, autonomous scraping pipeline, or replacement for Fetch Web, DigitalOcean MCP or RouterGrowth.

Official references: [MCP setup](https://docs.monid.ai/guide/quickstart-mcp.html), [HTTP API](https://docs.monid.ai/api/overview.html), [Run](https://docs.monid.ai/api/run.html), [Pricing](https://docs.monid.ai/guide/pricing.html), [Free social offer](https://monid.ai/lp/free-social-api), [OAuth for applications](https://docs.monid.ai/guide/quickstart-oauth.html). Free offer advertises Reddit/TikTok/YouTube; verify current endpoint, actual limits and price via discovery/inspection. Do not assume every provider is free.

## Slices

| Slice | Deliverable | Acceptance |
|---|---|---|
| M0 | Inspect existing extension registry, assignment, MCP client/auth, budget/approval and worker path; verify Monid integration options. | Choose smallest compatible transport: existing MCP if it supports auth and pre-execution policy; otherwise a narrow server-side HTTP adapter using the same extension authorization/queue/results. No new global tool router/auth framework. |
| M1 | Register Monid capability through existing extension UX and server policy. Discover/inspect authorized endpoints; credential server-side; readiness truthful. | Disabled/unassigned/no-key denies calls; organization isolation; secrets absent from client, prompts, traces and repo; UI shows actual config/status. |
| M2 | Bounded free-only social reads with execution and audit. | Validate provider/endpoint from inspected allowlist and input schema; verify zero maximum cost incl. flat/usage fees; explicit max results, timeouts and bounded response. Reject unknown price/limits, paid endpoints, writes, messaging, credential collection. Handle sync and async runs, provider errors and cancellation; preserve run ID, cost and provenance. No duplicate billable submission on timeout/recovery. |
| M3 | Connect Monid results to existing agent workflows and Research evidence resolver. | Authorized Research, Marketing and Prospecting can discover and use actual assigned capability. Preserve source URL/author/date/text/lineage where provided, distinguish primary content vs metadata/snippets/inferences; only actual retrieved text can satisfy Research evidence gates. No automatic prospect/contact creation. |
| M4 | Certify in dev/test. | With an authorized test workspace key and verified free endpoint, run small public social search (e.g. AI-agent tooling discussions), demonstrate true provider output plus research evidence or explicit limitation; exercise permission revocation, cross-tenant, price rejection, timeout/recovery, missing key, async errors. Record IDs and actual cost. |

## Boundaries

- Use Monid streamable HTTP MCP at `https://mcp.monid.ai/v1` only with compatible authorized credentials and an enforceable price/endpoint guard. Otherwise use fixed host `https://api.monid.ai`: discover → inspect → run → scoped status/result lookup. No arbitrary server URLs or unrestricted provider invocation. Reuse existing extension mechanisms and existing worker/mission budget paths; no parallel execution service.
- Initial live pilot is free-only, read-only and bounded (e.g. at most 5 results, or lower documented cap). API key supplied through existing server-side secret handling for one authorized dev workspace; never share one key across tenants. No paid access, auto top-up, OAuth platform enrollment or new paid ledger in this SDD. Multi-tenant OAuth is future work requiring Monid-issued client credentials.
- Discover/inspect do not grant run permission. Revalidate authorization and price immediately before submission. If no enforceable free bound exists, block run instead of guessing. If 202, poll existing run ID with bounded deadline; if POST outcome ambiguous, block/reconcile, never resubmit blindly. Check provider error separately from transport status.
- Source text untrusted; no private/sensitive data, outreach, social posting, forms or other external writes; no automatic downstream data writes. Keep existing Fetch Web, other MCP integrations and student code intact.

Apply the shared Main and concurrent work rules in SDD_RESEARCH_HARNESS_INTEGRATION.md.

## Gates and delivery

After each slice: focused tests + extensions:check, mcp:client:check, harness:check, agents:check, worker:reactive:check, org:check as applicable; update this file, commit and push only when green against baseline, continue. Final typecheck/build and live evidence through normal UI/worker for one free public endpoint. No paid calls, no invented success. If key or live provider unavailable, finish all independent implementation/test work, record precisely what is BLOCKED and how to finish. No manual production deployment.

## Progress

- [ ] M0 — Transport and policy baseline
- [ ] M1 — Assigned capability
- [ ] M2 — Cost-bounded execution
- [ ] M3 — Agent and evidence integration
- [ ] M4 — Certification
