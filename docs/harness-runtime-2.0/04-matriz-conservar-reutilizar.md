# 04 — Matriz de decisión: conservar, modularizar, reutilizar, adaptar, construir

**Cómo leerla:** cada fila es una unidad de decisión con un dueño técnico implícito, un esfuerzo estimado (días-persona de un equipo que ya conoce el código) y un criterio de aceptación. Las estimaciones son de orden de magnitud, no compromisos.

Leyenda de esfuerzo: **S** ≤3 días · **M** 4–10 · **L** 11–25 · **XL** >25.

---

## 1. CONSERVAR (no tocar; es el activo)

| # | Elemento | Archivo / tabla | Por qué se conserva | Riesgo de tocarlo |
|---|---|---|---|---|
| C1 | Cola durable de actividades | `convex/harnessActivities.ts` + `schema.ts#harnessActivities` | Lease, claim atómico, idempotencia, recuperación lectura/escritura probada en 12 escenarios | Romper la garantía de "no re-ejecutar efectos" |
| C2 | Misiones y presupuesto autorizado | `convex/agentMissions.ts`, `convex/lib/missionBudget.ts` | Reserva/consumo/liquidación atómica; base del enforcement multi-tenant | Sobregasto o bloqueo de trabajo legítimo |
| C3 | Propuestas y aprobaciones | `schema.ts#agentToolProposals`, `convex/lib/extensionApproval.ts`, flujo `confirmProposalId` en `route.ts` | Claim `pending → executing`, una sola ejecución, decisión de rol | Ejecución duplicada o no autorizada |
| C4 | Checkpoints operativos | `convex/agentCheckpoints.ts`, `src/lib/checkpointServer.ts` | Estado del turno separado del historial; permite "continuar" sin repetir | Pérdida de reanudación |
| C5 | RBAC y scopes | `convex/lib/authz.ts`, `chatScope`, `activityScope`, `artifactScope`, `orgSession` | Aislamiento validado en la consulta, no en el prompt | Fuga cross-tenant |
| C6 | Contratos de arnés | `convex/lib/harnessContracts.ts` | Declarativos, versionados, con capacidades honestas | Pérdida de la semántica de especialista |
| C7 | Catálogo único de tools | `src/modules/agents/toolCatalog.ts` | Fuente única para prompt, validador, UI y permisos | Divergencia prompt/ejecución |
| C8 | Blueprint con confianza | `convex/lib/blueprint.ts`, `workspaceBlueprints` | `confirmed/researched/hypothesis/unknown` es un diferencial epistémico | Convertir hipótesis en hecho |
| C9 | Telemetría de uso | `convex/inferenceUsage.ts` + tabla | Tokens, caché, latencia, costo por llamada | Pérdida de la línea base de coste |
| C10 | Eventos de orquestación | `schema.ts#orchestratorEvents` | 30+ tipos con idempotency key y `ack` | Pérdida de traza operativa |
| C11 | Suite de verificación | 54 archivos en `script/*.mjs` | Red de seguridad de toda la migración | Regresiones invisibles |
| C12 | Artefactos con scope y storage | `convex/extensionArtifacts.ts`, `artifactScope` | Resultados grandes fuera del prompt, con hash | Pérdida de evidencia |

---

## 2. MODULARIZAR (mismo comportamiento, otra frontera)

| # | Qué | De dónde sale | A dónde va | Esfuerzo | Criterio de aceptación |
|---|---|---|---|---|---|
| M1 | **Kernel del turno** | `app/api/chat/respond/route.ts` (4.154 L) | `@avril/harness-core`: `runTurn(command): AsyncIterable<TurnEvent>` | **XL** | Golden trace: mismo comando → misma secuencia de eventos y mismos efectos que hoy; `route.ts` queda <150 L como adaptador |
| M2 | **Ejecutor de tools** | `executeAgentTool.ts` (3.224 L) | `ToolPort` + un módulo por dominio (datos, tareas, blueprint, extensiones, delegación, comunicación) | **L** | 53 tools con su test; ningún archivo >600 L; el catálogo no cambia |
| M3 | **Cliente Convex** | `convexServer.ts` (1.473 L, `as any`) | `@avril/harness-adapter-convex` con tipos generados de `api` | **M** | 0 `as any` en el adaptador; typecheck estricto; contrato versionado |
| M4 | **Worker** | `script/harness-worker.mjs` + adaptadores | `@avril/harness-daemon` + `@avril/harness-adapters-*` | **M** | `avril daemon` ejecuta la cola con las mismas garantías; `harness:worker` sigue funcionando |
| M5 | **Memoria** | `src/modules/memory/*` | `ContextEngine` (interfaz) + `legacy` (implementación actual) | **M** | `ContextPlan` con coste por componente; mismos tokens ±5% en el caso MotusDAO |
| M6 | **Prompt** | `buildAgentSystemPrompt.ts` (541 L) | `ContextEngine.assemble` con bloques tipados y coste | **M** | Bloques declarados (identidad, política, tools, estado, memoria, observaciones) con presupuesto por bloque |
| M7 | **Gobernanza** | Reglas dispersas en `route.ts` + `executeAgentTool` + `extensionPolicy` | `PolicyPort` con política declarativa evaluable | **L** | Un solo punto de decisión `allow/deny/approve/budget`; tests de tabla |
| M8 | **Contratos y tipos** | `convex/lib/*` importado desde `src` y `script` | `@avril/harness-contracts` (paquete compartido, sin runtime) | **S** | Worker deja de importar `.ts` desde `.mjs`; build único |
| M9 | **Telemetría** | `inferenceUsage` + `orchestratorEvents` + logs sueltos | `TelemetryPort` con spans OTel-compatibles y hash chain | **M** | Un turno produce un trace exportable y verificable |
| M10 | **API de gestión** | 95 `route.ts` con formas ad hoc | `/v1/*` versionado + SDK tipado | **L** | Dashboard consume `/v1/*`; contratos publicados; breaking changes con versión |

---

## 3. REUTILIZAR (código de terceros, licencia permisiva)

| # | Qué | Fuente | Licencia | Cómo se integra | Esfuerzo | Riesgo |
|---|---|---|---|---|---|---|
| R1 | **Selector MMR con presupuesto de tokens** | RootRouter (servicio externo) | MIT | **Consumido vía `ContextSelectionProvider`**; sin copia en Avril (ADR-0001) | **S** | Medio: depende de la disponibilidad y del contrato del servicio; se mitiga con `FakeSelectionProvider` y degradación a `null` |
| R2 | **Cálculo de similitud/MMR/TF-IDF** | RootRouter `math/*` | MIT | **No se copia**; queda del lado de RootRouter | — | Bajo |
| R3 | **Esquema de reflexión y validación** | `src/modules/metacognition/*` (ya propio) + `gerryalvrz/metacognition` | Propia | Ya en uso | — | — |
| R4 | **Especificación del checkpoint de compactación de 9 secciones** | openclaw `docs/concepts/compaction.md` | MIT | Copiar la **especificación** (prompt + validador), no el código | S | Bajo |
| R5 | **Modelo de datos del DAG de summaries** | lossless-claw `docs/architecture.md` + paper (CC BY 4.0) | MIT / CC BY | Reimplementar tablas y algoritmo | M | Bajo (diseño, no código) |
| R6 | **Protocolo de run/eventos** | hermes-agent `/v1/runs` | MIT | Copiar el **contrato** (202 + SSE + approve/steer/stop) | S | Bajo |
| R7 | **`BackendProtocol`** | deepagents | MIT | Portar la interfaz a TS para el sistema de archivos del agente | S | Bajo |

**No se reutiliza como dependencia** (y por qué): hermes-agent (monolito), openclaw (sin superficie de librería), deepagents (LangGraph), letta V1 (retirado), letta-code (TS/Bun mono-inquilino), paperclip (Postgres+Node24+Rust, telemetría ON, EE), lossless-claw (plugin de OpenClaw).

---

## 4. ADAPTAR (algoritmo o patrón, con implementación propia)

| # | Qué | Fuente | Qué se toma | Qué se descarta | Esfuerzo |
|---|---|---|---|---|---|
| A1 | **Compactación como vista, no borrado** | deepagents | Evento de compactación + prefijo evicto + archivo de recuperación; estado crudo intacto | LangGraph, checkpointer | **M** |
| A2 | **Offload de resultados a artefactos** | deepagents + diseño I02 | Umbral (~20k tok) → artefacto con hash + stub con head/tail + `read_artifact` | Backends de sandbox | **M** |
| A3 | **Escalera de compactación de 3 niveles** | lossless-claw | normal → agresiva → truncación determinista con marcador | SQLite, hooks de host | S |
| A4 | **Recall en 3 pasos** | lossless-claw | `grep` → `describe` → `expand_query` con presupuesto y citas de ids | Sub-agente específico | **M** |
| A5 | **Deuda de compactación diferida** | lossless-claw / openclaw | Marcar deuda y drenar en `maintain()`, no bloquear la respuesta | — | S |
| A6 | **Fencing de escritor** | hermes-agent | `runtime_epoch` validado en cada escritura; admisiones `unknown` que no se reproducen | SQLite concreto | **M** |
| A7 | **Worker receipts con digest** | hermes-agent | Resultado ordenado + digest + no podar con trabajo vivo | — | S |
| A8 | **Wake queue con coalescing y tiers** | paperclip | Coalescing por proceso, prioridad y aging | Postgres/Drizzle | **M** |
| A9 | **Protocolo de ejecución desacoplada** | paperclip PRP | Ticket de un solo uso → lease corto, outbox durable, comandos idempotentes, capability negotiation | Rust runner (es `0.0.0`) | **L** |
| A10 | **Provenance estructural** | openclaw | `origin class`, `session kind`, `supersession key` como columnas que el modelo no escribe en prosa | Filesystem/SQLite | **M** |
| A11 | **Audit ledger metadata-only** | openclaw | Sin contenido, pseudónimos, retención configurable | 30 días fijos | S |
| A12 | **Policy-as-code triple** | openclaw | sandbox vs tool policy vs elevación; deny gana; binding de aprobación a comando+cwd+hash de entorno | Su modelo de exec | **L** |
| A13 | **Memoria como filesystem con índice** | letta-code | `MEMORY.md` como índice + divulgación progresiva por rutas | Estado en archivos JSON | **M** |
| A14 | **Rubric/juez acotado** | deepagents | Juez con `max_iterations` y veredictos para metacognición | LangChain | S |
| A15 | **Storage init explícito** | openclaw | "Un mountpoint vacío no se convierte en storage" | — | S |

---

## 5. CONSTRUIR (nadie lo tiene; es la diferenciación)

| # | Capacidad | Por qué nadie la tiene | Diseño | Esfuerzo | Depende de |
|---|---|---|---|---|---|
| B1 | **Modelo de proceso longitudinal** (`processes`, obligaciones, cierre, retrospectiva) | Los proyectos analizados son episódicos o de plano de control sin obligaciones | Doc 03 §5 | **L** | M1 |
| B2 | **Bitemporalidad de hechos y decisiones** | Ningún property graph mainstream la tiene nativa; nadie la modela en agentes | Doc 03 §4.4 | **L** | B1 |
| B3 | **Provenance elemental con hash y cadena** | RootRouter no hashea contenido; openclaw no guarda contenido; ninguno tiene DAG de derivación | Doc 03 §4.6 | **M** | M9 |
| B4 | **Los cuatro grafos** (Repo/Interaction/Topology/Domain) | RootRouter los tiene decorativos; nadie más los tiene | Doc 03 §4.2 + doc 08 | **L** | B2, B3 |
| B5 | **Recuperación L1/L2/L3 con presupuesto** | Parcial en lossless-claw, pero acoplado a OpenClaw | Doc 03 §4.3 | **M** | M5, R1 |
| B6 | **Política declarativa evaluable** | OpenClaw tiene policy-as-code de exec; nadie tiene política de negocio por proceso | Doc 03 §7 | **L** | M7 |
| B7 | **Runtime portable** (CLI/daemon/API/eventos/scheduler/librería) | Todos son aplicación o librería de framework, no ambos | Doc 03 §3 | **XL** | M1–M4 |
| B8 | **Benchmark longitudinal empresarial** | AgingBench y Beyond pass@1 miden envejecimiento y fiabilidad, no proceso+economía+auditoría | Doc 06 | **L** | B1, B2 |
| B9 | **Ledger de presupuesto único** (tokens + USD, reserva y liquidación conciliadas) | Nadie tiene enforcement multi-tenant | Doc 05 fase 2 | **M** | C2, M7 |
| B10 | **Export verificable de proceso** | Nadie ofrece "prueba" de lo que pasó | Doc 03 §4.6 | S | B3 |

---

## 6. Matriz resumida por capa

| Capa | Conservar | Modularizar | Reutilizar | Adaptar | Construir |
|---|---|---|---|---|---|
| Harness | C6, C7 | M8 | R6 | A10 | — |
| Runtime | C4, C11 | **M1**, M2 | R7 | A6, A8, A9 | **B7** |
| Workers | C1 | M4 | — | A7 | — |
| Orquestación | C2, C3, C10 | M7 | — | A8, A9 | B1, B6 |
| Contexto | C8 | M5, M6 | R1, R2, R4 | A1–A5 | B5 |
| Memoria / meta | C9 | M5 | R3 | A13, A14 | B2, B3 |
| Gobernanza | C2, C3, C5 | M7 | — | A11, A12 | B6, **B9** |
| Telemetría | C9, C10 | M9 | — | A10, A11 | B3, B10 |
| Persistencia | C12 | M3 | — | — | B4 |
| Producto | — | M10 | — | — | **B1**, B8 |

---

## 7. Lo que NO se hace (y por qué)

| Tentación | Decisión | Motivo |
|---|---|---|
| Adoptar LangGraph/deepagents como runtime | **No** | Ataría el kernel, el estado y el HITL a Python + LangGraph; Avril ya tiene loop y gobernanza |
| Adoptar OpenClaw/Hermes como base | **No** | Son aplicaciones; adoptarlas convierte a Avril en un fork de ellas |
| Reemplazar Convex por Postgres ahora | **No** | Convex es el bus reactivo y el sistema de registro; la migración no aporta valor al producto |
| Desplegar Neo4j | **No ahora** | Límite de 4.096 rangos en Convex es suficiente para la primera versión; coste operativo sin retorno (doc 08) |
| Construir un vector store propio | **No** | `pgvector`/Qdrant/LanceDB si hace falta; Convex vector solo en actions |
| Meter telemetría on-chain | **No** | Datos de tenant fuera del tenant; "inmutable ≠ verificable" |
| Reescribir el Dashboard | **No** | Es un cliente; se le cambia la fuente (de `/api/*` a `/v1/*`) sin reescribirlo |
| Un plugin SDK completo en la v1 | **No** | Primero `ToolPort` + extensiones MCP existentes; el SDK llega cuando haya terceros |
