# Gu?a de Integraci?n: Prospecci?n, Avril Data y Hermes Router

## 1. Arquitectura y Separaci?n de Responsabilidades
- **Dashboard / API (`app/api/chat/respond/route.ts`, `convex/serverOrchestration.ts`):** Encola actividades en Convex (`assignHarnessActivity`) o enruta turnos conversacionales hacia seats externos (`callAgentRouter`). Nunca guarda secretos en cliente.
- **Worker de Arneses (`script/harness-worker.mjs`):** Reclama actividades (`claimNextHarnessActivity`), ejecuta `script/harness-adapters.mjs` y `script/harness-prospects-adapter.mjs`, y publica resultados en **Runs** (`completeHarnessActivity`).
- **Agent Router (`router/agent-router.mjs`):** Proxy HTTP en loopback (`127.0.0.1:4010`) que expone `POST /run` y `GET /health` con Bearer auth (`ROUTER_TOKEN`), resuelve `seatRef` en `SEATS_FILE` (`0600`) y propaga `X-Hermes-Session-Id`.
- **Avril MCP (`mcp/avril-mcp.mjs`):** Servidor JSON-RPC 2.0 de solo lectura (`127.0.0.1:4020`) autenticado por hash SHA-256 (`MCP_TOKENS_FILE`) aislado por `(sessionId, agentKey)`.

## 2. Actividades de Prospecci?n y Avril Data
- **`github_discovery_original`:** Ejecuta `harness/original/prospecting/prototipo.py` y registra m?tricas en **Runs**.
- **`github_discovery`:** Ejecuta `runProspecting` (`queries`, `maxCandidates`) verificando HTTP 200, >=3 repositorios y se?ales t?cnicas; registra resultados en **Runs**.
- **`discover_prospects`:** Ejecuta `runDiscoverProspects` (`objective`, `icp`, `entityType`, `maxCandidates`, `collectionKey?`), canonicaliza URLs (anti-SSRF), exige evidencia textual, reserva tokens en `agentMissions` y persiste registros deduplicados en **Avril Data** (`avrilData.createRecord`).
- **Prerrequisitos operativos de `discover_prospects`:** (1) backend Convex sincronizado con `upstream/main` (`npx convex dev --once`), (2) `missionId` activo con saldo de tokens, (3) colecci?n Avril Data con `agentAccess: "read_write"` y campo `url` de identidad, (4) b?squeda (`web_search_exa` o `you-search`) + API key de inferencia.

## 3. Enrutamiento, Sesi?n y Atribuci?n con Hermes
1. Vincular seat externo: `node script/attach-external-seat.mjs --session-id <sessionId> --agent-key marketing --seat-ref hermes:enterprise:hermes_test_01`
2. El Dashboard env?a `POST /run` con `{ seatRef, runtimeSessionKey: "avril:<sessionId>:<agentKey>[:<epoch>]", message }` y cabecera `Authorization: Bearer <AGENT_ROUTER_TOKEN>`.
3. El router inyecta `X-Hermes-Session-Id` y el `apiKey` del seat sin exponer credenciales en respuestas ni logs; Convex atribuye mensajes a `authorId = agentKey` y `meta.sources = ["Agent Router ? <seatRef>"]`.
4. **L?mites F1 vs F2/F3:** F1 cubre turnos de conversaci?n (`POST /run`) y lectura aislada (`avril-mcp`); delegaci?n de actividades desde Hermes y escritura MCP quedan para F2/F3.
