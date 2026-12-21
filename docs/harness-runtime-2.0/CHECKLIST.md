# Checklist persistente — Avril Harness Runtime 2.0

**Uso:** este archivo es el checkpoint de continuidad. Cada slice actualiza su
estado y deja evidencia; no se abre una fase nueva sin cerrar la anterior o
anotar el bloqueo.

## Protocolo por slice

- [ ] `git diff --check`
- [ ] Revisión del diff limitada a los archivos modificados
- [ ] Parse/syntax check de los archivos modificados
- [ ] Unit tests o checks directos del cambio
- [ ] Checks focalizados si se tocan permisos, aislamiento, presupuestos, aprobaciones, persistencia o idempotencia
- [ ] Commit incremental

## Protocolo al cerrar fase

- [ ] `npm run typecheck` si cambian tipos, contratos o interfaces
- [ ] Checks específicos de los módulos afectados
- [ ] Actualizar este checklist
- [ ] Commit incremental

## Protocolo final del SDD

- [ ] `npm run typecheck`
- [ ] `npm run harness:test`
- [ ] `npm run p0:verify`
- [ ] Regresión offline integral
- [ ] `npm run build` una sola vez (repetir solo si falla y se corrige)
- [ ] Consolidar resultados y pruebas funcionales para validación manual

---

## P0 — Línea base e instrumentación

- [x] Traza encadenada, provenance, auditoría y métricas
- [x] 6 escenarios / 9 variantes reproducibles
- [x] `npm run p0:verify`, `npm run p0:test`
- [x] Commit `627bb39`

## P1 — Contratos, módulos puros y puertos

- [x] `packages/harness-contracts` v1.0.0
- [x] 6 módulos puros extraídos con shims
- [x] 7 puertos + fakes
- [x] `ContextSelectionProviderV1` (RootRouter externo)
- [x] Presupuesto de familia sin enforcement
- [x] Provenance con 5 clases epistémicas y verificación separada
- [x] `typecheck` + `build` + 21 tests
- [x] Commit `6b6b1dc` y docs `56687db`

## P2 — Kernel de turno

- [x] `@avril/harness-runtime` con `runTurn` sobre puertos
- [x] Builder de contexto (sistema + historial + mensaje)
- [x] Loop con `TurnBudget`, checkpoints, telemetría, provenance y auditoría
- [x] `JsonStore` local (persistencia JSON atómica) + `InMemoryStore` reutilizado
- [x] Adaptador OpenAI-compatible implementado (P2/P3) y probado
- [x] Tests offline: loop, tool, presupuesto, checkpoint, parada por presupuesto
- [x] `npm run runtime:test` (5/5)
- [x] Adaptador `StorePort` sobre Convex (`createConvexStore` + wiring con wrappers reales) — 4 tests offline
- [x] `ToolPort` sobre `executeAgentTool` (lecturas reales) + wiring en `src/lib/harness/agentToolPort.ts` — 4 tests
- [x] Kernel materializa escrituras como propuestas pendientes (`proposalId`, `executed:false`) con auditoría `proposal.created`
- [x] Confirmación/ejecución de propuestas: `claimProposal` → `ToolPort.execute(proposalId)` → `executeConfirmedAgentTool`; endpoint `POST /v1/proposals/:id/decide`; 4 tests
- [x] Puente `/api/harness/turn` con auth de la app + adaptadores Convex/tools/modelo reales (aditivo; no sustituye a `route.ts`)
- [x] Flag `HARNESS_KERNEL=1` en `route.ts` (default off) + runner compartido `src/lib/harness/runKernelTurn.ts`
- [x] Arnés de paridad de trazas (`avril parity --a --b`): eventos, tool calls, tokens y stopReason
- [ ] Validación de paridad con trazas reales de `route.ts` (entorno aislado)
- [x] Escrituras `direct` ejecutan en el turno (incluye `delegate_to_agent`); reutiliza `executeConfirmedAgentTool` y su flujo de delegación
- [x] Presupuesto de familia: cálculo reutilizado + gate opt-in por comando (`enforceFamilyBudget`)
- [x] Idempotencia persistente: `JsonStore` y Convex (`harnessTurns` + funciones server) integradas en el adaptador
- [x] `harnessTurns` validado en dev y en producción (2026-12-21)

## P3 — CLI

- [x] `avril run`, `avril doctor`, `avril help` (`--fake` para pruebas)
- [x] Config local y `AVRIL_HOME`
- [x] Tests de CLI con modelo fake (3/3)
- [x] Adaptador OpenAI-compatible (sin red en tests)
- [x] `avril chat` (REPL) y `avril replay` (resumen de trace JSONL)

## P4 — Daemon

- [x] Cola durable local (`FileQueue`) con lease, intents y persistencia JSON
- [x] `runDaemonOnce`: recupera leases vencidos, reclama y completa/falla
- [x] Tests de reclamación, recuperación, fallo y reapertura (4/4)
- [x] Scheduler de jobs por intervalo que encola sin ráfagas (`Scheduler.tick`)
- [x] Comando `avril daemon` (cola + scheduler + handler de kernel)
- [x] Heartbeat del daemon (`writeHeartbeat/readHeartbeat`) y estado de cola en `avril daemon`

## P5 — API

- [x] `POST /v1/turns`, `GET /v1/turns/:id`, `GET /v1/turns/:id/events` (SSE), `cancel`, `capabilities`
- [x] Auth por token opcional; `avril serve`
- [x] Tests con fetch local (2/2)
- [x] Contrato `/v1` publicado en `GET /openapi.json`
- [x] Mecanismo de compatibilidad: flag `HARNESS_KERNEL` en `/api/chat/respond` (default off)
- [ ] Validación de paridad del flag con tráfico real

## P6 — Contexto v2

- [x] Recuperación L1 vía `ContextSelectionProvider` (bloque `<memoria_recuperada>` como dato)
- [x] RootRouter: SDK real instalado (`rootrouter`), adaptador `selectContext` con interfaz versionada, wiring en `runKernelTurn` y CLI/API; degradación si falta
- [x] Metacognición longitudinal: `MetacognitionStore` + `runReflectionCycle` (JSON validado, cap 20, selección léxica)
- [x] Provenance persistente: `JsonProvenanceStore` + CLI (`run`/`serve`/`daemon`)
- [x] Artefactos: `JsonArtifactStore`, offload por umbral en el kernel, `artifactRef` + preview y tool `read_artifact`; wiring CLI
- [x] Reanudación: `getLatestCheckpoint` (JsonStore y adaptador Convex) + nota `<checkpoint>` inyectada con `resume: true`
- [x] Reanudación sin re-ejecución por firma (tool+argsHash): checkpoint guarda firmas y el kernel marca `already_completed`
- [x] Tests legacy vs selección y degradación sin provider (3/3)
- [x] Motor A/B (`compareContextEngines`) con prueba de evidencia/tokens
- [ ] Corrida A/B sobre los escenarios P0 con datos reales

## P7 — Proceso y bitemporal

- [x] `ProcessStore`: procesos, hechos con `validFrom/validTo/recordedAt`, obligaciones y cierre
- [x] `factsAsOf(validAt, txAt)` y `tick` (obligaciones vencidas)
- [x] Tests de supersesión, vigencia, transacción y obligaciones (2/2)
- [x] Bitemporalidad completa: hechos inmutables + `factsAsOf(validAt, txAt)` con versión conocida en cada tiempo
- [x] Grafo de proceso (`ProcessGraph`): proyección de entidades/hechos/obligaciones y vecindad acotada
- [x] API de procesos: crear, obtener, hechos (`asOf`), obligaciones y `tick`
- [x] Grafo de conocimiento (derivaciones) y topología de agentes (`can_delegate_to`)
- [x] CLI de proceso (`create`, `fact`, `asof`, `tick`, `get`)
- [x] Grafo de interacción: `projectTrace` (turno → tool calls, aristas `called`/`produced`)

## P8 — Empaquetado

- [x] Dockerfile mínimo del runtime (`packages/harness-runtime/Dockerfile`) + run self-host documentado local
- [x] `avril serve` y `avril daemon` como entrypoints del contenedor
- [x] Perfiles gestionados `local|server|seat` (`resolveProfile`) usados por doctor/serve/daemon
- [ ] Validar perfiles y secretos en despliegue gestionado real
- [x] `avril doctor` extendido (store, cola, provenance, artefactos, heartbeat y disponibilidad de RootRouter)
- **Estado:** slice inicial; sin validación de imagen en entorno real.

---

## Bloqueos abiertos

| ID | Descripción | Estado |
|---|---|---|
| B1 | `toolSchema.ts`/`toolSelection.ts` dependen de `convex/lib/blueprint.ts` | Pendiente de extraer tipos/validadores de Blueprint |
| B2 | Sin workspaces npm; resolución por rutas relativas | Decisión de empaquetado (P8) |
| B3 | Adaptador Convex real y E2E requieren entorno aislado | Pendiente de validación autorizada |
| B4 | Backfill de provenance | Diseño listo; ejecución prohibida en P1 |


---

## Integración funcional CLI ↔ Dashboard (2026-12-14)

- [x] CLI conectado (`--backend convex`) vía `/api/harness/turn`, mismo `runKernelTurn` del Dashboard
- [x] Autenticación CLI: token + wallet + membresía real (`listMyOrganizations`); sesión/organización/agente validados
- [x] Permisos por agente: `resolveTurnAgentPolicy` con `resolveAgentIdentity`, `toolsForAgent`, `selectAgentTools`
- [x] Tools reales (arneses, Extensions, MCP/integraciones, Avril Data, Company Blueprint) con `harnessType`/`chatId`
- [x] RootRouter real en el flujo servidor (`webpackIgnore`), historial + ventana histórica de Convex
- [x] Grafos reales (Blueprint, Avril Data, topología, provenance, interacción) integrados al Context Engine
- [x] Metacognición por sesión/agente conectada al runner
- [x] Provenance, auditoría y telemetría persistidas en `orchestrationEvents`; uso con `latencyMs`/`ok`
- [x] Streaming SSE de eventos del kernel para actividad del CLI y `avril orgs|sessions|agents`
- [x] Validación real: aislamiento entre organizaciones, continuidad, permisos de agente y herramientas de negocio
- [ ] MCP operativo (el catálogo `list_integrations` responde; faltan OAuth/proveedores en el entorno)
- [x] Despliegue de `harnessTurns` a producción y E2E productivo
- [x] Despliegue de `harnessTurns` en **dev** y en **producción** (2026-12-21, `outstanding-swordfish-684`)

**Evidencia funcional real (NIM `thinkingmachines/inkling-2-mini`):**
- `get_company_blueprint` → "Avril Lab" con propuesta de valor real.
- `data_query_records` (O1 Prospectos Piloto) → "Franco Carballar".
- `list_extensions` → Fetch Web; `list_integrations` → estado real de conectores/MCP.
- Arnés `prospecting` con `list_activities` → 5 actividades.
- RootRouter seleccionó memoria real (p. ej. 36-39 fragmentos) y 10 de 17 mensajes históricos en la prueba de ventana.
- 54 eventos `harness.telemetry`, 33 `harness.audit`, 12 `harness.provenance`; 12 filas `inferenceUsage` del harness.
- Continuidad: `COBALT-927` recordado en el turno siguiente de la misma sesión.
- Aislamiento: 403 por organización no autorizada, `SESSION_ORG_MISMATCH`, `AGENT_NOT_FOUND` y `TOOL_NOT_ALLOWED`.
- Metacognición: consulta real devolvió 0 lecciones activas; la inyección está cubierta por la prueba de kernel, sin demostración con lección real.


## H1 — Seguridad y ejecución

- [x] Idempotencia atómica: `claimTurn` antes de inferir (lock de archivo local + mutación serializada en Convex); `TURN_IN_PROGRESS` si hay lease vivo
- [x] Recuperación ante interrupciones: checkpoint + firmas + idempotencia
- [x] Autorización de API por organización (`orgScope`: token + organización obligatoria)
- [x] Presupuesto de misión: reserva/liquidación en el kernel
- [x] Runner del Dashboard conecta `missionId` y presupuesto autorizado del request
- [x] Contabilidad real: `costUsd` por llamada en `usage`, precios por entorno
- [x] Mecanismo de paridad (`avril parity`)
- [ ] Validación de paridad con tráfico real

## H2 — Integración cognitiva

- [x] Duplicación corregida: los items recuperados se excluyen del historial
- [x] Recuperación selectiva L1 con presupuesto y sin duplicar historial
- [x] La recuperación consulta memoria histórica (ventana anterior al historial reciente)
- [x] Cuatro grafos como fuente de recuperación (`graphCandidates` + `createGraphContextSource`) con permisos, vigencia y presupuesto
- [x] Metacognición conectada: lecciones como bloque opcional en el prompt del turno (CLI/daemon)
- [x] Metacognición en el runner del Dashboard (`getMetacognitionLessons` por sesión/agente; sin lecciones activas en la sesión de validación)
- [x] Provenance, auditoría y telemetría persistentes en CLI (`provenance.json`, `audit.json`, `telemetry.jsonl`)
- [x] Resolución bitemporal con autoridad (contract > policy > user > agent > inference), vigencia y registro

## H3 — Consolidación funcional

- [x] Identificador de modelo correcto en CLI (`resolveModel.modelId`)
- [x] CLI carga `.env.local` y usa NVIDIA NIM (`thinkingmachines/inkling-2-mini`) sin fallback a proveedores de pago
- [x] Indicadores de actividad en `run`/`chat`: contexto/memoria, tokens ensamblados, inferencia (proveedor/modelo/tiempo), tools, persistencia, total y tokens
- [x] Timeout explícito (`--timeout-ms`, `--inference-timeout-ms`), cancelación Ctrl+C y reintentos acotados de errores transitorios
- [x] Mismo kernel en CLI/API/daemon y puente/flag del Dashboard
- [x] Runner compone provenance, auditoría y telemetría con el turno (`createHarnessComposition`)
- [x] Validación de Convex/Docker/continuidad registrada como pendiente de infraestructura

## Validación V4 — cierre offline (actualizada 2026-12-21)

| Check | Resultado |
|---|---|
| `npm run typecheck` | ✅ |
| `npm run harness:test` | **120/120** |
| `npm run p0:verify` | ✅ reproducible (digest `c3c24eb…`) |
| Regresión offline | ✅ incluida en `harness:test` (P0 + P1 + runtime/CLI/API/contexto/grafo/proceso/paridad) |
| `npm run build` | ✅ |

## Pendiente de infraestructura real (no ejecutado)

| ID | Validación | Motivo |
|---|---|---|
| I1 | `harnessTurns` (schema/funciones) en Convex aislado | No se despliega Convex en esta rama |
| I2 | Adaptador Convex/E2E de `/api/harness/turn` | Requiere entorno aislado autorizado |
| I3 | Paridad con tráfico real de `route.ts` (`avril parity`) | Requiere trazas reales |
| I4 | Imagen Docker y perfiles `server`/`seat` | Requiere host/contenedor real |
| I5 | Inferencia facturable y benchmarks longitudinales | Prohibido en esta fase |
| I6 | Backfill de provenance | Prohibido en P1; diseño listo |

## Bloqueos de implementación restantes

| ID | Descripción | Estado |
|---|---|---|
| B1 | `toolSchema.ts`/`toolSelection.ts` dependen de `convex/lib/blueprint.ts` | Pendiente de extraer tipos/validadores de Blueprint (P2 futuro) |
| B2 | Sin workspaces npm; resolución por rutas relativas | Decisión de empaquetado |
| B4 | Backfill de provenance | Diseño listo; ejecución no autorizada |

## Producción (2026-12-21)

- [x] `main` es la única rama; código del harness integrado y desplegado en Vercel (`https://app.avril.life`).
- [x] Convex producción (`outstanding-swordfish-684`) con `harnessTurns` y funciones del harness.
- [x] `HARNESS_KERNEL=1` en producción; solo intercepta chats de agentes (`sessionId` + `agentKey`).
- [x] Harness en producción con NVIDIA NIM (`thinkingmachines/inkling-2-mini`); `NVIDIA_API_KEY` y `AVRIL_MODEL_*` configurados en Vercel.
- [x] Sesión de prueba productiva **Harness Production Smoke** en **Avril.Life** (`swarm-strategy`).
- [x] CLI conectado validado contra producción con `get_company_blueprint` (respuesta real).
- [x] `/api/chat/respond` con `HARNESS_KERNEL` validado por sesión firmada: `kernel:true`, `reply` y `result`.
- [x] `inferenceUsage` de producción verificada (`provider: nvidia`, modelo NIM, `ok: true`).
- [x] Eventos productivos de `harness.telemetry`, `harness.audit` y `harness.provenance` verificados.
- [x] Runbook en [`PRODUCTION-RUNBOOK.md`](PRODUCTION-RUNBOOK.md).
- [x] `load_tools` ahora amplía las tools disponibles en el mismo turno.
- [x] CLI `sessions --new --name` crea sesiones reales con orquestador nativo.
- [x] Rate limit best-effort en `/api/harness/turn`.
- [ ] Tokens CLI por usuario/agente en lugar de `DASHBOARD_APP_TOKEN` global.
- [ ] Aprobación/rechazo de propuestas desde CLI (hoy se aprueban en el chat de agentes del Dashboard).
- [ ] Cancelación remota real de turnos iniciados desde CLI.
- [ ] MCP operativo con OAuth/conector real.
- [ ] Lecciones reales de metacognición en producción y ciclo que las genere.
- [ ] Retención/archivado de eventos y rate limit distribuido.

