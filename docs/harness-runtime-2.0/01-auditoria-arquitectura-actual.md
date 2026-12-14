# 01 — Auditoría de la arquitectura actual de Avril

**Repositorio auditado:** `Avril-Dashboard` · commit `25bff20` · árbol de trabajo al 2026-12-13.
**Alcance:** solo lectura. No se ejecutaron servicios, no se modificó el repositorio, no se desplegó nada.
**Método:** lectura de código y documentación en el working tree, más conteo de líneas/archivos con `wc`, `grep` y `glob`. Las cifras son del árbol auditado y sirven para dimensionar, no como métrica de calidad.

---

## 0. Resumen en una página

Avril **ya no es un monolito**. Es un sistema distribuido de facto con **seis procesos propios** sobre un único sustrato de estado (Convex):

```
                    ┌──────────────────────────────────────────┐
                    │              Convex (SaaS)                │
                    │  68 tablas · storage · HTTP API · colas   │
                    └───────▲─────────▲──────────▲─────────────┘
                            │         │          │
   ┌────────────────┐  ┌────┴─────┐ ┌─┴───────┐ ┌┴──────────────┐
   │ Next.js (UI+API)│  │ Worker   │ │ Deleg.  │ │ Router/MCP/   │
   │ 21 páginas      │  │ arneses  │ │ runner  │ │ Bridge (Node) │
   │ 4.154 líneas en │  │ (daemon) │ │ (hijo)  │ │               │
   │ /api/chat/respond│ └──────────┘ └─────────┘ └───────────────┘
   └────────────────┘
```

Lo que falta **no es arquitectura**: es **contrato**. El motor de ejecución (el turno del agente) vive dentro de un route handler de Next.js de 4.154 líneas, y todos los demás modos de ejecución lo invocan por HTTP (`runAgentTurn` es literalmente un re-export del `POST`). Esa es la dependencia estructural que impide que el runtime sea portable, embebible o instalable localmente.

**Fortalezas poco comunes que hay que preservar** (son el activo real del producto):

1. **Gobernanza con reserva real de presupuesto** (tokens y USD) por actividad, sesión y organización, con estados `reserved/settled/released/uncertain`. Ninguno de los proyectos externos analizados tiene enforcement duro multi-tenant comparable.
2. **Aprobaciones con reclamación atómica** (`pending → executing`) y propuestas persistidas; una propuesta no se ejecuta dos veces.
3. **Cola durable con lease, idempotencia y recuperación**, con política explícita de "lectura reencolable / escritura bloqueada para revisión humana".
4. **Multi-tenancy real** (`organizationId` en 81 puntos del esquema, con scopes de chat/actividad/artefacto).
5. **Telemetría de ejecución ya normalizada** (tokens, caché, latencia, costo, tool calls, eventos de orquestación, evidencias de tarea).
6. **Una suite de verificación de 54 archivos de test** ejecutables por `npm run *:check`, que es la red de seguridad del plan de migración.

**Debilidades estructurales** (detalle en §5):

- Motor acoplado a Next.js, a `Request`/`NextResponse` y al cliente HTTP de Convex sin tipar (`client as any`).
- Contexto puramente conversacional: **no hay recuperación** de lo que el resumen omitió; los resultados voluminosos se truncan y no se persisten (documentado por el propio equipo en `docs/I02_ROOTROUTER_EXPERIMENT.md` como P1–P11).
- Sin *streaming*, sin cancelación cooperativa durante la inferencia y sin snapshot/rollback del estado del turno.
- Dos sistemas de presupuesto (en memoria `TurnBudget` y en Convex `agentMissions`) sin un ledger único que los concilie.
- El "arnés" son cinco especialistas con adaptadores **en proceso** (Python/Node) que comparten el mismo worker: cualquier adaptador lento o que llame al modelo bloquea un carril.
- No hay modelo de *proceso* longitudinal: hay sesiones, misiones, tareas y actividades, pero la unidad "proceso de negocio que dura 90 días" no existe como entidad de primera clase.

---

## 1. Topología real de ejecución

| # | Superficie | Entry point | Qué ejecuta | Estado real |
|---|---|---|---|---|
| 1 | **App Next.js** (Vercel o `next start`) | `app/**/route.ts`, 21 páginas | UI de gestión **y** el motor del turno | Producción (dev según docs) |
| 2 | **Worker de arneses** | `script/harness-worker.mjs` (731 líneas) | Cola `harnessActivities`, 5 arneses, heartbeat, reconciliación, scheduler de metacognición | Daemon; no desplegado a producción |
| 3 | **Delegation runner** | `script/delegation-runner.mjs` → `POST /api/orchestration/delegations/run` | Turno hijo aislado (proceso separado) | Implementado, dev |
| 4 | **Agent Router** | `router/agent-router.mjs` (228 líneas), `127.0.0.1:4010` | Proxy HTTP a *seats* externos (Hermes) | Servicio systemd |
| 5 | **Avril MCP** | `mcp/avril-mcp.mjs` (17 KB), `127.0.0.1:4020` | JSON-RPC de solo lectura, aislado por `(sessionId, agentKey)` | Servicio systemd |
| 6 | **OpenClaw Bridge** | `bridge/openclaw-bridge.mjs` (156 líneas) | Puente HTTP al gateway OpenClaw | Ad hoc (túnel/tmux) |
| 7 | **Convex deployment** | `convex/*.ts` | Persistencia, funciones, storage, cola reactiva | Producción |

Observaciones:

- **Ya hay más de un runtime.** El worker y el runner de delegaciones ya ejecutan turnos fuera de Next (el runner llama por HTTP a Next). La independencia del runtime es, por tanto, un problema de **empaquetado y contrato**, no de reescritura.
- **Convex es el bus de integración** entre los seis procesos. No hay broker ni bus de eventos propio: la "reacción" es una suscripción reactiva de Convex sobre `nextQueuedActivities`.
- **`convex/crons.ts` está vacío.** Todo lo programado (metacognición) lo dispara el worker llamando al endpoint HTTP de Next. Es una dependencia circular operativa: sin la app levantada, no hay metacognición.

---

## 2. Mapa por responsabilidad

### 2.1 Harness (identidad, política, catálogo de capacidades, contrato del turno)

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `src/modules/agents/agentPersonas.ts` | 221 | Identidad canónica por `agentKey`; `orchestrator` / `harness` / `generic`; `authorized`, misión, capacidades y límites. Regla de honestidad: sin arnés real no hay tools elevadas. |
| `src/modules/agents/buildAgentSystemPrompt.ts` | 541 | Prompt de sistema por capas: identidad, política, taxonomía de capacidades, equipo activo, Blueprint, intenciones, contrato de tools, lecciones de metacognición, GenUI. |
| `src/modules/agents/toolCatalog.ts` | 903 | **53 tools** con `kind: read|write`, args, permisos, precondiciones y descripciones. Fuente única para prompt, validador y UI. |
| `src/modules/agents/toolSchema.ts` | 324 | JSON Schema exacto por tool, definición nativa OpenAI, validación y mensajes de error accionables (`path`, `expected`, `received`, `hint`). |
| `src/modules/agents/toolProtocol.ts` | 306 | Protocolo textual legado (parseo/emisión de bloques de tool) para proveedores sin *function calling*. |
| `src/modules/agents/toolSelection.ts` | 162 | Set base de tools por rol y `load_tools` bajo demanda (`MAX_LOADED_TOOLS = 6`). |
| `src/modules/agents/turnMeta.ts`, `turnClosing.ts` | 157/71 | Metadatos del turno y textos de cierre por motivo de parada. |
| `src/modules/agents/toolErrors.ts` | 96 | Saneamiento de errores y vocabulario de estados (`queued` ≠ ejecutado). |
| `src/modules/harness/readiness.ts` + `readinessServer.ts` | 856/117 | Motor determinista de preparación: qué se puede empezar, con qué caveats y qué falta. |
| `convex/lib/harnessContracts.ts` | 707 | Los 5 contratos canónicos (marketing, prospecting, b2b, support, research): responsabilidad, conocimiento base, capacidades implementadas/conectables/futuras, actividades y reglas por intención. |
| `convex/lib/harnessActivities.ts` | 648 | Catálogo de actividades por arnés, allowlist de lecturas reencolables, actividades de sistema (`extension_invoke`, `agent_delegate_turn`). |

**Veredicto:** es el activo más maduro y el que menos hay que tocar. El contrato de arnés ya es **declarativo y versionado en código**; lo que falta es extraerlo a un paquete y darle un esquema de manifiesto.

### 2.2 Runtime y agent loop

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `app/api/chat/respond/route.ts` | **4.154** | **Todo el runtime del turno**: auth, rate limit, resolución de modo (`architect|agent`), confirmación/cancelación de propuestas, resolución de proveedor, memoria, contexto, loop de tools, síntesis, presupuesto, checkpoints, telemetría, cierre. |
| `src/lib/inference.ts` | 348 | Adaptador OpenAI-compatible: `callOpenAICompatible`, `extractToolCalls`, `extractUsage`, resolución Venice/genérico, timeout y abort. |
| `src/modules/agents/runAgentTurn.ts` | 8 | `export { POST as runAgentTurn }` — el "runner" público **es** el handler HTTP. |
| `src/modules/memory/budget.ts` | 289 | `TurnBudget`: estimación con overhead, ratio de calibración, reserva de síntesis, topes de entrada/salida/total, costo, motivo de parada. |
| `src/lib/checkpointServer.ts` + `convex/agentCheckpoints.ts` | 110/171 | Checkpoint operativo por turno (`running/paused/synthesizing/completed/failed`), `completedToolCallIds`, `pendingToolCalls`, `nextSteps`, `lastError`, `modelState`. |
| `src/lib/veniceModel.ts` | 17 | Resolución de modelo Venice y etiqueta. |

**Cómo funciona el loop hoy** (verificado en código):

1. Resuelve identidad, chat y scope; persiste el mensaje del usuario.
2. Carga memoria (resumen + ventana reciente), intenciones, Blueprint, equipo, lecciones y checkpoint previo.
3. Construye **una vez** el `input` (system + resumen + nota + historial + mensaje) y en cada paso reenvía el prompt **completo** más `loopMessages` (`docs/AGENT_HARNESS_EVOLUTION.md` §6 y `docs/I02_ROOTROUTER_EXPERIMENT.md` §3.1).
4. Loop hasta `AGENT_LOOP_MAX_STEPS`: selecciona tools, llama al modelo (nativo o textual), valida, ejecuta lecturas en paralelo (máx. 6), escrituras secuenciales con propuesta, persiste `agentToolCalls`, actualiza checkpoint.
5. Si no cabe otra inferencia, entra en **síntesis** con contexto compacto (reserva de 8k por defecto).
6. Cierra con `TurnBudget` + telemetría (`inferenceUsage`) y mensaje de cierre.

Límites confirmados en código:

- **Sin streaming** (`grep stream` = 0 en la ruta).
- **Cancelación** solo por timeout de fetch (`AbortController`, 60 s); la cancelación de delegación es cooperativa a nivel de BD (`cancelRequestedAt`), no interrumpe una inferencia en curso.
- **No hay rollback**: si el turno falla a mitad, quedan tool calls ejecutadas y un checkpoint; no hay compensación.
- **El prompt se reconstruye en cada paso** desde los mismos objetos en memoria; no hay caché de prefijo explícita (solo la del proveedor, si la ofrece).

### 2.3 Workers

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `script/harness-worker.mjs` | 731 | Daemon: suscripción reactiva, claim atómico, lease, heartbeat agrupado, reconciliación, reencolado, scheduler de metacognición. |
| `script/harness-activity-adapters.mjs` | 1.029 | Adaptadores reales por actividad (39.9 KB). |
| `script/harness-adapters.mjs` | 706 | Adaptadores de los arneses originales (27.5 KB). |
| `script/harness-prospects-adapter.mjs` | 652 | Prospección (GitHub/Exa, canonicalización de URLs, deduplicación). |
| `script/harness-original-adapters.mjs` | 344 | Puentes a los prototipos Python (`harness/original/*`). |
| `script/delegation-runner.mjs` | 61 | Lanza el turno hijo por HTTP y cierra la actividad con el estado real. |
| `script/harness-worker-stats.mjs` | 42 | Contadores de estado del worker. |
| `harness/original/{marketing,prospecting,b2b,support}` | — | Prototipos Python/Node originales preservados como fuente de verdad de cada especialista. |
| `harness/research/` | — | Especialista de investigación: instrucciones, perfiles y manifiesto. |

**Veredicto:** el worker es sólido (idempotencia, lease, recuperación). Su problema es de **empaquetado**: importa TypeScript de `convex/lib/*.ts` desde un `.mjs`, carga `.env.local`, y su lógica de negocio está en scripts sueltos, no en una librería versionada. No es reutilizable por un tercero sin copiar el repo.

### 2.4 Orquestación

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `convex/serverOrchestration.ts` | 1.847 | Sesiones, agentes, eventos, actividades, propuestas, control plane. |
| `convex/agentMissions.ts` | 770 | Misiones: autorización de presupuesto, reserva, consumo, liquidación, pausa/cancelación. |
| `convex/agentDelegations.ts` | 627 | Delegaciones padre→hijo, reanudación, cancelación, recuperación. |
| `convex/tasks.ts` | 994 | Kanban: tareas, columnas, comentarios, evidencias, revisión. |
| `convex/serverMetacognition.ts` | 577 | Ciclos de reflexión con claim/lease, experiencia, lecciones. |
| `src/lib/orchestrationSwarmGuardrails.ts` | 264 | Guardrails de spawn/orquestación. |
| `src/lib/swarmyServer.ts` | 660 | Cliente server-side de actividades, extensiones y resultados. |
| `src/lib/agentRouter.ts` | 68 | Cliente del Agent Router (seats externos). |
| `src/modules/communication/consult.ts` | 430 | Consulta síncrona entre agentes (sin tools). |
| `src/modules/team/recommendation.ts` | 47 | Recomendación compartida de equipo (UI + orquestador). |

**Modelo de orquestación real:** orquestador (`swarm-strategy`) + 5 especialistas; delegación de **profundidad 1**; herramientas de coordinación (`consult_agent`, `send_agent_message`, `request_delegation`); inbox persistente (`agentMessages`) que no despierta al destinatario; reanudación reactiva del padre al terminar el hijo.

**Veredicto:** funcional y bien acotado, pero **sin grafo de agentes consultable**: la topología (quién puede delegar a quién, con qué presupuesto y qué resultado) está implícita en el código y en filas de `agentDelegations`. No hay una vista de topología ni una política declarativa de coordinación.

### 2.5 Context engineering

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `src/modules/memory/config.ts` | 107 | 9+ variables `MEMORY_*`; tres presupuestos distintos (historial, inferencia, turno). |
| `src/modules/memory/context.ts` | 388 | Estimación (`chars/4`), selección de ventana, decisión de compactación, transcripción, prompt de compactación, saneo, bloques `<memoria_historica>` / `<observacion_herramienta>`. |
| `src/modules/memory/compactChat.ts` | 220 | Compactación por LLM con CAS sobre el cursor. |
| `src/modules/memory/toolArtifacts.ts` | 133 | Umbral de artefacto y preview. |
| `convex/chatMemory.ts` | 313 | Lectura de ventana/tramo/traza y `appendChatSummaryServer` con CAS. |
| `src/lib/blueprintResearch.ts` + `convex/lib/blueprint.ts` | 341/380 | Blueprint empresarial con confianza (`confirmed/researched/hypothesis/unknown`). |

**Diagnóstico (coincide con el documento interno I02):** el contexto es *conversacional y acumulativo*. El resumen es la única puerta a lo antiguo; lo que el resumen omite es irrecuperable en la práctica (P1), hay tope duro de 900 tokens con truncado silencioso (P2), deriva por re-summarización (P3), el resumen se inyecta como `system` (P4), los resultados de tools no se persisten (P6) y no hay recuperación (P1).

**Lo que sí está bien:** la separación L0–L4 (instrucciones/permisos/intenciones/estado operativo **nunca** entran al resumen), el CAS del cursor, el aislamiento por `(org, sesión, agente)` y los bloques de datos delimitados.

### 2.6 Memoria y metacognición

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `convex/schema.ts` — `chats` (L432–470) | — | `summary`, `summaryTokens`, cursor, conteo de mensajes, `lastSummarizedAt`. |
| `convex/chatMemory.ts` | 313 | Ventana, tramo, traza y append de resumen. |
| `convex/serverMetacognition.ts` | 577 | Estado por agente, cadencia, lease, experiencia, lecciones, ciclos. |
| `src/modules/metacognition/*` | 5 archivos, ~480 | `experience`, `lessons`, `prompt`, `reflection`, `skill` (SKILL.md, esquema de reflexión). |
| `src/lib/metacognitionRunner.ts` | 150 | Ciclo acotado: una inferencia, validación estricta, persistencia. |
| `app/api/orchestration/metacognition/*` | 3 rutas | Estado, enable/disable, trigger manual. |

**Metacognición v0.1 es real y bien hecha:** deshabilitada por defecto, cadencia 24 h, una sola inferencia por ciclo, validación local del JSON, lease de 90 s, máximo 20 lecciones activas, selección de ≤3 lecciones por coincidencia léxica (≤800 chars) e inyección como "asesoramiento opcional, no instrucción". Lo que no tiene: compartición entre agentes, detección de contradicción semántica, retiro por obsolescencia y **memoria de largo plazo del proceso** (solo lecciones tácticas).

### 2.7 Gobernanza y presupuestos

| Archivo | Líneas | Responsabilidad |
|---|---:|---|
| `convex/lib/authz.ts` | 108 | RBAC owner/admin/operator/viewer. |
| `convex/lib/chatScope.ts`, `activityScope.ts`, `artifactScope.ts` | 35/72/49 | Aislamiento por organización/sesión/agente en cada lectura. |
| `convex/lib/missionBudget.ts` | 54 | Contrato puro de saldo de misión (autorizado − consumido − reservado). |
| `convex/agentMissions.ts` | 770 | Reserva/consumo/liquidación atómica en Convex. |
| `convex/lib/extensionPolicy.ts` | 537 | Política de extensión: permisos, aprobación humana, allowlist, transporte. |
| `convex/lib/extensionCosts.ts` | 205 | Costo cotizado, reserva USD, liquidación, estado incierto. |
| `convex/lib/extensionApproval.ts` | 133 | Aprobación por propuesta, reclamación atómica. |
| `schema.ts` — `agentToolProposals` (L633) | — | Propuesta persistida: `pending → executing → completed/failed/cancelled`. |
| `schema.ts` — `harnessActivities` (L1082) | — | `budgetReservedTokens`, `budgetReservedUsd`, `budgetSettledUsd`, `budgetSettlementState`, `budgetQuoteActivityId`. |
| `src/lib/mcpSecurity.ts` | 237 | Autenticación por hash, allowlist, límites de payload. |

**Veredicto:** la gobernanza es el **mayor diferencial competitivo** del código actual. Ya resuelve lo que ningún proyecto de referencia resuelve: presupuesto autorizado por misión, reserva viva, liquidación con estado `uncertain` cuando el efecto externo es desconocido, y aprobación de un solo uso. El defecto es la **doble contabilidad** (§5, B5) y que las políticas viven en TypeScript, no en una política declarativa evaluable.

### 2.8 Telemetría y provenance

| Tabla / archivo | Contenido | Uso |
|---|---|---|
| `inferenceUsage` (L879) | modelo, proveedor, tokens prompt/completion/caché, `cachedTokens`, latencia, costo, `turnId`, `callKind`, `contextBreakdown` | Coste por turno y por modelo |
| `agentToolCalls` (L661) | tool, args, ok, error, `runId`, `activityId`, `toolCallId`, checkpoint | Traza de ejecución |
| `orchestratorEvents` (L1006) | 30+ tipos (`activity.*`, `delegation.*`, `approval.decided`, `error.reported`), `idempotencyKey`, `ack`, `timestamp`, refs de repo/branch/patch/test | Ledger operativo por tenant |
| `auditLogs` (L1003) | actor, acción, recurso, metadata | Auditoría de seguridad |
| `extensionArtifacts` (L1263) + `artifactScope` | artefactos con scope, hash, storage | Evidencia y resultados |
| `taskEvidence` (L354) | evidencia por tarea (`activity`, `tool`, `message`, `url`, `manual`) | Provenance de trabajo |
| `dataEvents` (L1386) | cambios de registros de negocio | Historial de datos |
| `src/lib/extensionRunsView.ts` | 327 | Proyección de runs para UI |

**Qué falta para "provenance a nivel elemental":** no hay hash de contenido por tool result (sí hay `resultSha256` previsto en el diseño I02, no implementado), no hay cadena de custodia entre decisión → documento → versión → autoridad, y `orchestratorEvents` no es un log inmutable (es una tabla mutable con `ack`).

### 2.9 Persistencia e integraciones

| Componente | Detalle |
|---|---|
| **Convex** | 68 tablas, 16.327 líneas de funciones; storage nativo para artefactos; suscripciones reactivas usadas como cola; sin cron. |
| **Modelo de datos** | Documental, con `organizationId` en 81 referencias; claves foráneas por `v.id`; índices por tenant + estado + fecha. |
| **Extensiones** | `extensions` (L1167): `mcp | api | tool | skill`, transporte `http | stdio` con servidor allowlisted, tools con permiso `read|write`, `requiresHumanApproval`, `cost: none|metered`, `quoteToolId`, credenciales por referencia de entorno. `extensionJobs` para asíncronos (video), `extensionArtifacts` para resultados. |
| **MCP** | Cliente HTTP (`src/lib/mcpClient.ts`, 473) y stdio (`mcpStdioClient.ts`, 274) con allowlist de servidores. Servidor propio `mcp/avril-mcp.mjs`. Servidor Venice en `mcp/venice/server.mjs` (34 KB). |
| **OAuth** | `convex/oauth.ts` (538), `src/lib/oauth/*` (runtime, store, crypto, discovery), Google Workspace, DigitalOcean. |
| **Gateway** | `convex/lib/gatewayProviders.ts`, `src/lib/gateway/digitalOceanControlPlane.ts` (492), `gatewayTargets`. |
| **Pagos** | Stripe (`src/lib/stripe*.ts`, `billingPlans.ts`). |
| **Identidad** | SIWE + sesión firmada (`src/lib/sessionAuth.ts`, `src/lib/siwe/*`), Human.tech (`humantech.ts`). |
| **Web3** | Celo/ERC-8004 (`celo8004.ts`), ENS (`motusns.ts`) — fuera del camino del runtime. |

---

## 3. Tabla maestra de archivos (los que importan)

| Área | Archivo | L | Rol | Acoplamiento |
|---|---|---:|---|---|
| Harness | `src/modules/agents/toolCatalog.ts` | 903 | Catálogo de 53 tools | Puro |
| Harness | `src/modules/agents/buildAgentSystemPrompt.ts` | 541 | Prompt de sistema | Puro (importa contratos) |
| Harness | `convex/lib/harnessContracts.ts` | 707 | Contratos de arnés | Puro (Convex types) |
| Runtime | `app/api/chat/respond/route.ts` | **4.154** | Turno completo | **Next + Convex + red** |
| Runtime | `src/lib/inference.ts` | 348 | Adaptador de proveedor | Red |
| Runtime | `src/modules/memory/budget.ts` | 289 | Presupuesto del turno | Puro |
| Runtime | `src/lib/checkpointServer.ts` | 110 | Checkpoints | Convex HTTP |
| Tools | `src/modules/agents/executeAgentTool.ts` | **3.224** | Ejecutor de 53 tools | Convex + HTTP + MCP |
| Tools | `src/modules/agents/toolSchema.ts` | 324 | JSON Schema + validación | Puro |
| Contexto | `src/modules/memory/context.ts` | 388 | Ventana, compactación, bloques | Puro |
| Contexto | `src/modules/memory/compactChat.ts` | 220 | Compactación LLM | Convex + inferencia |
| Memoria | `convex/chatMemory.ts` | 313 | Ventana/tramo/CAS | Convex |
| Meta | `convex/serverMetacognition.ts` | 577 | Ciclos y lecciones | Convex |
| Workers | `script/harness-worker.mjs` | 731 | Daemon de cola | Convex + TS importado |
| Workers | `script/delegation-runner.mjs` | 61 | Turno hijo | HTTP a Next |
| Orquestación | `convex/serverOrchestration.ts` | 1.847 | Sesiones/agentes/actividades | Convex |
| Gobernanza | `convex/agentMissions.ts` | 770 | Presupuesto autorizado | Convex |
| Gobernanza | `convex/lib/extensionPolicy.ts` | 537 | Política de capacidades | Puro |
| Telemetría | `convex/inferenceUsage.ts` | 160 | Registro de uso | Convex |
| Integraciones | `convex/extensions.ts` | 1.627 | Registro y ejecución | Convex + red + stdio |
| Cliente | `src/lib/convexServer.ts` | 1.473 | Fachada HTTP a Convex | **`client as any`** |
| API | `app/api/**/route.ts` (95 rutas) | 11.799 | Superficie HTTP | Next |

Totales del repositorio: **convex 16.327 líneas**, **src 41.380**, **app 15.705**, **components 12.939**; **123 scripts** de operación/verificación, **54 con tests**.

---

## 4. Grafo de dependencias del turno

```mermaid
graph TD
  R[app/api/chat/respond/route.ts] --> CS[src/lib/convexServer.ts]
  R --> INF[src/lib/inference.ts]
  R --> BP[buildAgentSystemPrompt.ts]
  R --> TC[toolCatalog.ts]
  R --> TS[toolSchema.ts]
  R --> TP[toolProtocol.ts]
  R --> SEL[toolSelection.ts]
  R --> EX[executeAgentTool.ts]
  R --> MEM[src/modules/memory/*]
  R --> BUD[budget.ts]
  R --> CKPT[checkpointServer.ts]
  R --> ROUTER[agentRouter.ts]
  R --> SWARM[swarmyServer.ts]
  EX --> CS
  EX --> MCP[mcpClient / mcpStdioClient]
  EX --> EXT[extensions/*]
  MEM --> CS
  CKPT --> CS
  CS -->|HTTP| CONVEX[(Convex deployment)]
  R -->|HTTP| PROV[(Venice / DeepSeek / NIM)]
  EX -->|HTTP| EXTAPI[(APIs externas / MCP)]
  W[harness-worker.mjs] -->|HTTP| CONVEX
  DR[delegation-runner.mjs] -->|HTTP| R
  W -->|HTTP| R
```

Todo pasa por Convex. Esa es la buena noticia: **el sustrato ya es un servicio**, y cualquier runtime nuevo solo necesita hablar su contrato. La mala: `convexServer.ts` es una fachada de 1.473 líneas con nombres de función como strings y `client as any`, sin tipos generados ni versionado del contrato.

---

## 5. Los diez acoplamientos que bloquean la independencia

| # | Bloqueo | Evidencia | Severidad | Coste de resolver |
|---|---|---|---|---|
| **B1** | **El motor vive en un route handler** | `route.ts` 4.154 líneas; el loop (L2562–3700), la síntesis (L2623), la confirmación de propuestas (L769–1000) y la memoria están en el mismo `POST` | Crítica | Alto (extracción) pero mecánico |
| **B2** | **El "runner" es el handler HTTP** | `runAgentTurn.ts` = `export { POST as runAgentTurn }`; el runner de delegaciones importa una ruta de Next | Crítica | Bajo (una vez exista kernel) |
| **B3** | **Cliente Convex sin contrato tipado** | `convexServer.ts`: `(client as any).query('serverChats:createChatServer', …)` en 1.473 líneas | Alta | Medio (codegen de `api`) |
| **B4** | **Ejecutor de tools monolítico** | `executeAgentTool.ts` 3.224 líneas, 53 tools, Convex + HTTP + MCP + stdio en un archivo | Alta | Medio (partir por dominio) |
| **B5** | **Doble contabilidad de presupuesto** | `TurnBudget` en memoria vs. `agentMissions`/`harnessActivities` en Convex; sin conciliación explícita ni asiento único | Alta | Medio |
| **B6** | **Prompt construido acoplando estado y política** | `buildAgentSystemPrompt` (541) recibe 10+ fuentes y concatena; no hay `ContextPlan` con coste por componente | Media | Bajo-medio |
| **B7** | **Contexto sin recuperación** | P1–P11 de `docs/I02_ROOTROUTER_EXPERIMENT.md`; `agentToolCalls` no persiste resultado | Alta | Medio |
| **B8** | **Sin streaming ni cancelación** | 0 ocurrencias de `stream`; abort solo por timeout | Media | Medio |
| **B9** | **Scheduler circular** | El worker llama por HTTP a la app para metacognición | Media | Bajo |
| **B10** | **Worker importa TS de Convex desde `.mjs`** | `import { HARNESS_TYPES } from '../convex/lib/harnessActivities.ts'` | Media | Bajo (paquete compartido) |

---

## 6. Activos que hay que conservar tal cual

1. **`harnessActivities` como cola durable** con lease, idempotencia y política lectura/escritura. Es correcto y probado (`docs/WORKER_REACTIVE.md`, 12 escenarios reales).
2. **`agentMissions` + reserva/liquidación** y el estado `uncertain` para efectos externos desconocidos.
3. **`agentToolProposals` con claim atómico** y la regla "una propuesta no está ejecutada".
4. **`agentCheckpoints`** como estado operativo separado del historial narrativo.
5. **`orchestratorEvents` + `inferenceUsage` + `agentToolCalls`** como traza.
6. **Los contratos de arnés declarativos** (`harnessContracts.ts`).
7. **El catálogo único de tools** con permiso, precondición y `inputSchema`.
8. **La suite de verificación** (54 archivos de test por dominio).
9. **El Blueprint con confianza epistémica** (`confirmed/researched/hypothesis/unknown`).
10. **El modelo de aislamiento por organización/sesión/agente**, validado en la consulta, no en el prompt.

---

## 7. Deuda técnica relevante para el diseño

| Deuda | Impacto en Runtime 2.0 |
|---|---|
| `runAgentTurn` re-exporta un handler | Bloquea CLI y librería embebida |
| `convexServer` sin tipos | Bloquea publicar un SDK del runtime |
| `executeAgentTool` de 3.224 líneas | Bloquea plugins de terceros y pruebas por tool |
| Sin `ContextPlan` medible | Bloquea comparar context engines (benchmark propio) |
| Sin persistencia de resultados de tools | Bloquea provenance y recuperación |
| Sin modelo de "proceso" | Bloquea el objetivo de producto (longitudinal) |
| `crons.ts` vacío | Bloquea ejecución programada nativa |
| Sin migraciones versionadas de Convex | Riesgo al cambiar esquema en fases |
| 21 páginas de UI acopladas a `/api/*` con formas ad hoc | La API de gestión no está versionada |

---

## 8. Lo que no es el arnés (y conviene separar mentalmente)

- **Dashboard**: 21 páginas, ~12.9k líneas de componentes. Es **interfaz de gestión**; solo `TasksBoard.tsx` (más el provider) usa `convex/react`; el resto, 35 archivos, llama a `/api/*`.
- **Web3 / Celo / ENS / wallets**: capa de identidad y pagos; no participa del turno salvo para autorizar.
- **Founder / onboarding / marketing site**: producto separado que usa el mismo backend.

Mantener esta frontera clara es lo que permitirá que el Dashboard sea **opcional** para el runtime, tal como pide el objetivo 3.
