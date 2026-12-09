# Guía de Integración: Prospección, Avril Data y Hermes Router

## 1. Arquitectura y Separación de Responsabilidades
- **Dashboard / API (`app/api/chat/respond/route.ts`, `convex/serverOrchestration.ts`):** Encola actividades en Convex (`assignHarnessActivity`) o enruta turnos conversacionales hacia seats externos (`callAgentRouter`). Nunca guarda secretos en el cliente.
- **Worker de Arneses (`script/harness-worker.mjs`):** Reclama actividades (`claimNextHarnessActivity`), ejecuta `script/harness-adapters.mjs` y `script/harness-prospects-adapter.mjs`, y publica resultados en **Runs** (`completeHarnessActivity`).
- **Agent Router (`router/agent-router.mjs`):** Proxy HTTP en loopback (`127.0.0.1:4010`) que expone `POST /run` y `GET /health` con Bearer auth (`ROUTER_TOKEN`), resuelve `seatRef` en `SEATS_FILE` (`0600`) y propaga `X-Hermes-Session-Id`.
- **Avril MCP (`mcp/avril-mcp.mjs`):** Servidor JSON-RPC 2.0 de solo lectura (`127.0.0.1:4020`) autenticado por hash SHA-256 (`MCP_TOKENS_FILE`) aislado por `(sessionId, agentKey)`.

## 2. Actividades de Prospección y Avril Data
Documentación detallada en `harness/original/prospecting/README.md`:
- **`github_discovery_original`:** Ejecuta `harness/original/prospecting/prototipo.py` y registra métricas en **Runs**.
- **`github_discovery`:** Ejecuta `runProspecting` (`queries`, `maxCandidates`) verificando HTTP 200, ≥3 repositorios y señales técnicas; registra resultados en **Runs**.
- **`discover_prospects`:** Ejecuta `runDiscoverProspects` (`objective`, `icp`, `entityType`, `maxCandidates`, `collectionKey?`), canonicaliza URLs (anti-SSRF), exige evidencia textual, reserva tokens en `agentMissions` y persiste registros deduplicados en **Avril Data** (`data:upsertRecordServer`).
- **Prerrequisitos operativos de `discover_prospects`:** (1) backend Convex sincronizado (`npx convex dev --once`), (2) `missionId` activo con saldo de tokens, (3) colección Avril Data con `agentAccess: "read_write"` y campo `url` de identidad, (4) búsqueda (`web_search_exa` o `you-search`) + API key de inferencia.

## 3. Enrutamiento, Sesión y Atribución con Hermes
1. Vincular seat externo: `node script/attach-external-seat.mjs --session-id <sessionId> --agent-key prospecting --seat-ref hermes:enterprise:hermes_test_01`
2. El Dashboard envía `POST /run` con `{ seatRef, runtimeSessionKey: "avril:<sessionId>:<agentKey>[:<epoch>]", message }` y cabecera `Authorization: Bearer <AGENT_ROUTER_TOKEN>`.
3. El router inyecta `X-Hermes-Session-Id` y el `apiKey` del seat sin exponer credenciales en respuestas ni logs; Convex atribuye mensajes a `authorId = agentKey` y `meta.sources = ["Agent Router · <seatRef>"]`.
4. **Límites F1 vs. F2/F3:** F1 cubre turnos de conversación (`POST /run`) y lectura aislada (`avril-mcp`); delegación de actividades desde Hermes y escritura MCP quedan para F2/F3.
