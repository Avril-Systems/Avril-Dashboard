# 02 — Auditoría comparativa de los proyectos de referencia

**Fecha de evidencia:** 2026-12-14. **Método:** lectura de repositorios, licencias, documentación y código público (API de GitHub, `raw.githubusercontent.com`, npm/PyPI), más lectura del código propio de Avril. No se ejecutaron los proyectos de terceros, salvo el SDK de RootRouter (52+43+21 tests propios, en verde).

**Advertencia de lectura:** las cifras de estrellas, issues y releases son una foto del día y no miden calidad. Varios de estos proyectos publican cada semana; cualquier afirmación sobre su API puede caducar. Lo que sigue prioriza **diseño y licencia**, que cambian despacio, sobre métricas sociales.

---

## 0. La conclusión incómoda

Ninguno de los proyectos del encargo es "el arnés empresarial que ya existe". Tres son **aplicaciones** (hermes-agent, openclaw, paperclip), dos son **librerías de contexto** (deepagents, lossless-claw), uno es **infraestructura de contexto propia en fase beta** (RootRouter), uno es **un servidor retirado** (letta V1) y uno es **una plataforma de memoria** (Letta Code). Nota: Letta se cuenta como dos implementaciones (V1 retirada y Code viva), de ahí que el análisis cubra 8 entidades sobre 7 repositorios externos.

Y hay un patrón que se repite en todos:

| Capacidad que Avril necesita | ¿La tiene alguno? |
|---|---|
| Presupuesto duro multi-tenant con reserva y liquidación | **No** (solo límites por ejecución o por iteración) |
| Bitemporalidad real (tiempo válido ≠ tiempo de transacción) | **No** |
| Provenance a nivel de elemento con cadena verificable | **Parcial** (metadata + ids; sin hash de contenido ni linaje) |
| Multi-tenancy en OSS | **Solo Letta V1, retirado** |
| Contexto sin pérdida de facto (recuperable) | **lossless-claw, como plugin de OpenClaw** |
| Agent loop propio y portable | **Ninguno** (todos son o aplicación o capa sobre un framework) |
| Compactación estructurada de calidad | **openclaw** (checkpoint de 9 secciones), **lossless-claw** (DAG) |
| Cola durable con reclaim y receipts | **hermes-agent** (kanban + worker receipts) |

Es decir: **la diferenciación de Avril no está en el agent loop** (commodity, y bien resuelto por varios), sino en **gobernanza, longitudinalidad y provenance**, que es exactamente donde nadie tiene nada. Eso valida la estrategia: reutilizar el loop y el context engineering como patrones, y construir el resto.

---

## 1. Ficha por proyecto

### 1.1 RootRouter — `RootRouter/RootRouter`

| Dato | Valor |
|---|---|
| Qué es | "Context Infrastructure & Platform": SDK + proxy OpenAI-compatible + MCP + dashboard |
| Autor | Gerry Alvarez (`gerryalvrz`, MotusDAO) — **proyecto de la propia casa** |
| Licencia | **MIT** (estándar, sin addendum) |
| Stack | TypeScript, Node ≥20; deps del SDK: `dotenv`, `ethers`, `uuid` |
| Persistencia | **Un JSON por proyecto**, reescrito completo en cada `save()`; sin DB |
| Madurez | 0 releases, 82 commits, 1 mantenedor, `0.2.0-beta.1` en BETA.md vs `1.0.2` en npm; demos caídas al medir |
| Tests | 116 aserciones propias en verde (no hay runner estándar) |

**Qué resuelve bien:** `ContextEngine` + `ContextStore` + selección **MMR con presupuesto de tokens**, boosts (recencia, `pathPrefix`, `maxPerCommunity`), y un `ContextItem` genérico (`id`, `text`, `kind`, `agentId`, metadata, `timestamp`). **No llama al LLM**: eso lo hace embebible sin acoplarse a un proveedor.

**Qué no resuelve (verificado en código):**

- **RepoGraph**: solo dos tipos de arista (`imports`, `same_directory`), imports por **regex sin AST**, "comunidad" = `dirname`, vecinos capeados a 3.
- **InteractionGraph**: `Map` en RAM, aristas no dirigidas, `'delegation'` declarado pero nunca emitido, sin persistencia (no se serializa en `exportState`).
- **AgentTopologyGraph**: stubs con `rootNorm: 0.5` constante; `recommendAgentForQuery` ignora la query.
- **Enterprise Domain Graph**: **no existe** (0 ocurrencias de "ontology" / "domain graph").
- **Bitemporalidad**: no existe (0 ocurrencias de `validFrom`/`bitemporal`). Solo `timestamp` + TTL.
- **Provenance**: `chunkId = sha256(repo:path:startLine:endLine)` **sin hash de contenido** → un edit que conserva líneas produce el mismo id con texto distinto. El audit log guarda ids, no hashes.
- **Integridad "verificable"**: el contrato Celo guarda números **auto-reportados** sin hash ni firma; cualquiera puede escribir cualquier valor. Es inmutable, no verificable.
- **Proxy**: rompe el contrato de un loop de tools (confunde la última observación con el mensaje del usuario y deja la intención elegible para recorte).

**Riesgo estratégico:** `COMMERCIAL.md` reserva como producto propietario futuro *enterprise audit logs, managed telemetry, team analytics, managed dashboards, SLA* — precisamente las capas enterprise.

**Veredicto (actualizado por ADR-0001):** **REUTILIZAR como servicio externo + CONSTRUIR el resto.** RootRouter se mantiene como infraestructura independiente y se consume a través de un puerto (`ContextSelectionProvider`); **no se copia ni se absorbe** su selector. No adoptar sus grafos, su proxy ni su telemetría. Al ser proyecto propio, la decisión real es **de producto**: ¿RootRouter se convierte en la capa de grafo de Avril Harness (y se le añaden los cuatro grafos), o Avril Harness construye su capa de contexto y RootRouter queda como SDK independiente? La recomendación está en el documento 03.

### 1.2 hermes-agent — `NousResearch/hermes-agent`

| Dato | Valor |
|---|---|
| Qué es | Aplicación agente multi-superficie (CLI, TUI, gateway de 25+ canales, API, ACP, batch, cron, kanban) |
| Licencia | **MIT** + addendum: no reutilizar las credenciales OAuth de Google de Nous |
| Stack | Python 3.11–3.14 (monolito), SQLite por agente con FTS5 |
| Madurez | Altísima actividad; `v1.0.3`; ~56k issues abiertas (presión de mantenimiento) |

**Aportaciones directamente aplicables:**

1. **Control-plane HTTP `/v1/runs`**: `POST /v1/runs → 202 + run_id`, `GET /events` (SSE), `approve`, `steer`, `stop`, estados terminales normalizados (`completed/cancelled/failed/interrupted`). Es el contrato que Avril necesita para "API + eventos".
2. **Persistencia con fencing**: `runtime_epoch` como *owner fence* validado en cada escritura; admisiones durables (`queued → started → terminal|unknown`); `unknown` **nunca se reproduce**.
3. **Worker receipts** ordenados con digest y `ON DELETE RESTRICT` para no podar historial con trabajo vivo.
4. **Taxonomía de hooks** con tabla de *fire sites*: `pre_tool_call` (puede bloquear o escalar a aprobación), `pre_llm_call`, `pre/post_api_request` con `turn_id`/`api_request_id` para correlación.
5. **Presupuesto de iteraciones** por agente y por subagente (sin tope agregado padre+hijos: es un defecto, no un modelo).
6. **Canales de callbacks** (8 superficies: delta, tool, thinking, reasoning, status, step, tool progress, clarify) que desacoplan core y UI.

**Qué no tomar:** el monolito, las dependencias con pin exacto, la auto-compresión "lossy" como única estrategia, la aprobación por regex como frontera de seguridad.

**Veredicto:** **ADAPTAR (núcleo de persistencia, hooks y control-plane) + REFERENCIA (plataforma).** No como dependencia: es una aplicación; importar `AIAgent` arrastra 70+ tools, gateway y MCP.

### 1.3 openclaw — `openclaw/openclaw`

| Dato | Valor |
|---|---|
| Qué es | Gateway personal multi-canal con gateway WS tipado, nodes y apps nativas |
| Licencia | **MIT** limpio (OpenClaw Foundation, 501(c)(3)) |
| Stack | TypeScript, Node 24/26, SQLite por agente |
| Madurez | Muy alta; ~10.7k issues; repo ~23 GB |

**Aportaciones (las mejores del lote en gobernanza):**

1. **Compactación como checkpoint de 9 secciones fijas** (Goal, Pending asks, In progress, Next, Done, Decisions, Constraints, Exact identifiers, Unverified), presupuesto 6k tokens, actualización in-place, validación con un reintento, **nada se escribe si falla**, marca `qualityDegraded`. Es portable como especificación de prompt + validador.
2. **Policy-as-code triple**: sandbox (dónde corre) vs tool policy (qué existe, deny gana) vs `tools.elevated` (escape hatch que no puede sobrescribir un deny).
3. **Exec approvals ligadas** a comando + cwd + **hash del entorno** + hash de operandos; drift ⇒ deny. Sin UI de aprobación alcanzable ⇒ deny por defecto.
4. **Audit ledger metadata-only** con pseudónimos, retención 30 días, sin contenido. Patrón para provenance sin filtrar datos.
5. **Memoria en 5 tiers** con **provenance estructural** (`origin class`, `session kind`, `supersession key`) y reglas anti-recall-loop (contenido inyectado nunca se re-extrae como memoria).
6. **Context engine de 4 fases** (`ingest`, `assemble`, `compact`, `afterTurn`) + `maintain()`.
7. **Protocolo WS con codegen TypeBox → JSON Schema → Swift**; `connect.challenge` firmado; idempotency keys obligatorias.
8. **Storage locations con init explícito**: "un mountpoint vacío no debe convertirse en storage".

**Qué no tomar:** default "sandbox off" (correcto para asistente personal, incorrecto para enterprise), plugins in-process sin sandbox, SDK marcado experimental, repo de 23 GB.

**Veredicto:** **REFERENCIA CONCEPTUAL PRINCIPAL** para gobernanza, permisos, sandbox, protocolo de daemon y auditoría. Reutilización puntual de la **especificación** del checkpoint de compactación.

### 1.4 deepagents — `langchain-ai/deepagents`

| Dato | Valor |
|---|---|
| Qué es | "Batteries-included harness" sobre LangChain/LangGraph |
| Licencia | **MIT** |
| Stack | Python (Beta, 0.7.x), LangChain 1.6 / LangGraph 1.3 / LangSmith (dependencia dura) |
| Madurez | 24 releases/mes; API 0.x con deprecaciones |

**Aportaciones de context engineering (la mejor caja de herramientas del lote):**

1. **Compactación como vista, no borrado**: `_summarization_event` (cutoff + resumen + archivo); el estado crudo queda intacto para replay/auditoría.
2. **Offload a archivos**: tool result >20k tokens → `/large_tool_results/{id}` con stub; historial evicto → markdown append-only; binarios content-addressed (`sha256`).
3. **Presupuesto de petición con pre-flight**: reserva salida + 5%; si no cabe, `ContextOverflowError` **sin enviar**; un único reintento menor ante overflow del proveedor.
4. **Divulgación progresiva** de tools (`defer_loading`) para no invalidar la caché del prefijo.
5. **`BackendProtocol`** (`ls/read/write/edit/glob/grep/execute`) con `StateBackend`, `FilesystemBackend`, `StoreBackend`, `CompositeBackend`: la interfaz correcta para portar a TypeScript.
6. **`RubricMiddleware`** (juez con `max_iterations`, veredictos `satisfied/needs_revision/failed`) como patrón de metacognición acotada.

**Qué no tomar:** el loop (es LangGraph), el estado (es LangGraph), el checkpointer (es LangGraph), LangSmith como dependencia del SDK.

**Veredicto:** **REFERENCIA + VENDORIZAR ALGORITMOS** (MIT). No como dependencia estructural.

### 1.5 letta — `letta-ai/letta` y `letta-ai/letta-code`

**Hallazgo que cambia el encargo:** `letta-ai/letta` **está retirado**. Su `main` es una landing page; el servidor V1 vive en la rama `archive` y su `AGENTS.md` prohíbe usarlo en producción, benchmarks, demos o para copiar la implementación. `SECURITY.md`: "retired, unsupported, receives no fixes or security updates". Último tag 0.16.8 (2026-05). La implementación viva es **`letta-code`** (TypeScript/Bun, Apache-2.0, 67 versiones/mes).

**De V1 (solo lectura histórica):** el mejor modelo público de **memoria tipada** — `core` (bloques con límite, siempre en contexto, editables) / `archival` (pasajes con embedding) / `recall` (búsqueda híbrida de mensajes) — más `block_history` con `sequence_number` y `actor_type` (base para versionado, **no** bitemporalidad).

**De letta-code:** memoria como **filesystem git-versionado** con `MEMORY.md` como índice y divulgación progresiva por rutas; `dreaming`/reflection en background; `Wake` (el agente crea sus propios cron); atribución por actor (`X-Letta-Acting-User-Id`); presupuesto por ejecución (`LETTA_RUN_MAX_COST_USD`).

**Qué no tomar:** V1 (muerto), el modelo de tenencia (el OSS es mono-inquilino por diseño: "your application owns product state such as users, tasks"), el estado en archivos JSON.

**Veredicto:** **V1: descartar.** **letta-code: referencia conceptual fuerte** (memoria como FS versionado + divulgación progresiva + reflexión), no dependencia.

### 1.6 lossless-claw — `Martian-Engineering/lossless-claw`

| Dato | Valor |
|---|---|
| Qué es | Plugin de **context management sin pérdida** para OpenClaw (slot `contextEngine`) |
| Licencia | **MIT** (paper: CC BY 4.0) |
| Stack | TypeScript, Node 22+, SQLite (`node:sqlite`), única dep `@sinclair/typebox` |

**El mejor diseño público de compactación estructurada:**

1. **Historia inmutable + DAG de summaries**: hojas (desde mensajes) y condensados (desde summaries), cada nodo con `summaryId`, rango temporal, `descendantCount` y punteros a fuentes.
2. **`context_items`**: lista ordenada de lo que ve el modelo; compactar **sustituye** un rango por un summary, nunca borra.
3. **Escalada de 3 niveles**: normal (temp 0.2) → agresiva (temp 0.1, "solo hechos durables") → **truncación determinista** a ~512 tokens. Garantiza progreso aunque el modelo falle.
4. **Recall por herramientas**: `lcm_grep` (regex/FTS5 con presupuesto de escaneo), `lcm_describe`, `lcm_expand_query` (sub-agente acotado que recorre el DAG y cita ids).
5. **Deuda de compactación diferida** + `maintain()` + `doctor` + backups.
6. **Delegation grants** con scope, tope de tokens, TTL, revocación y anti-recursión.

**Matiz honesto:** "lossless" = retención + punteros + **recuperabilidad bajo demanda**; los summaries son lossy por diseño y el recall depende de que el modelo decida llamar la herramienta.

**Qué no tomar:** el acoplamiento al contrato de host de OpenClaw (`readSessionTranscriptVisibleMessageDelta`, fence por turno, `runtime.llm.complete`, reload generations). Como dependencia obliga a *ser* OpenClaw.

**Veredicto:** **REFERENCIA + ADAPTAR el modelo de datos**. Es la pieza que resuelve el problema P1/P2/P3 de Avril.

### 1.7 paperclip — `paperclipai/paperclip`

| Dato | Valor |
|---|---|
| Qué es | **Plano de control** para "empresas de agentes": org chart, goals, tickets, heartbeats, presupuestos, aprobaciones, secrets, plugins |
| Licencia | **MIT** (open-core de facto: "Paperclip EE" mencionado, sin código en el repo) |
| Stack | Node ≥24, pnpm, Turbo, **PostgreSQL**, Rust opcional para el runner |

**Aportaciones de plano de control:**

1. **Separación control-plane / execution-plane** explícita: *"Paperclip orchestrates. Agents run wherever they run and phone home."*
2. **Wake queue con coalescing**, prioridad en 4 tiers, *aging* de 60 min, fairness, y **atomic task checkout con execution locks**.
3. **Paperclip Runner Protocol (PRP)**: bootstrap ticket de un solo uso → lease corto, **outbox durable antes de enviar**, cursor acumulativo, comandos idempotentes (mismo id+input ⇒ mismo resultado), capability negotiation, fail-closed versioning, acciones semánticas proyectadas por run. Es el mejor diseño público de "ejecución desacoplada" del lote.
4. **`paperclipTurnContext` v1**: `owner` + `revision = sha256(...)` para atribución de contexto.
5. **Rotación de sesión** por `maxSessionRuns` / `maxRawInputTokens` / `maxSessionAgeHours`, con `nativeContextManagement: confirmed|likely|unknown|none` para eximir a los harness que ya compactan.
6. **Routines** (cron/webhook/API), `doctor`, `db:backup`, deployment modes `local_trusted` vs `authenticated` (loopback/lan/tailnet/public).

**Defectos que importan:** la memoria es experimental (conectores Mem0/Zep/… con flag apagado; *"There is no separate memory page, automatic conversation upload, or background memory sync"*); la compactación se **delega** al harness; RBAC fino está en la edición EE; **telemetría ON por defecto** (opt-out); PRP está "Proposed" y el paquete npm es `0.0.0`; 6.9k issues y churn diario.

**Veredicto:** **REFERENCIA de protocolo (PRP) y de patrones de orquestación/gobernanza.** No como dependencia.

### 1.8 Contexto interno ya existente (no es un repo de referencia, pero cuenta)

- **`LaunchHermes` / `LaunchOpenClaw` / `LaunchDSH`**: Avril ya **aprovisiona** estos runtimes como *seats* en contenedores por empleado (`POST /api/companies`, un contenedor por seat, 2.5 GiB, Caddy + TLS). Es decir: Avril Enterprise ya vende "empleados" que corren Hermes/OpenClaw/DSH.
- **`router/agent-router.mjs`**: Avril ya tiene un adaptador de *seats* externos con `seatRef` y `X-Hermes-Session-Id`.
- **`docs/I02_ROOTROUTER_EXPERIMENT.md`**: la evaluación interna de RootRouter (SDK vs proxy, latencias, ANN, P1–P11) es el mejor punto de partida para la capa cognitiva.

**Implicación estratégica:** Avril Harness no nace en el vacío. Nace compitiendo con tres runtimes que ya aprovisiona. Su ventaja debe ser **gobernanza + longitudinalidad + propiedad del contexto**, no "otro agente que llama tools".

---

## 2. Matriz comparativa (las 9 responsabilidades de Avril)

Leyenda: ● resuelto y reutilizable · ◐ parcial o con fricción · ○ no existe / no aplicable.

| Responsabilidad | RootRouter | hermes-agent | openclaw | deepagents | letta-code | lossless-claw | paperclip | **Avril hoy** |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| **Harness** (identidad, política, catálogo) | ○ | ● | ● | ◐ | ◐ | ○ | ● | ● |
| **Runtime / agent loop** | ○ (no llama LLM) | ● | ● | ◐ (LangGraph) | ● | ○ | ○ (delega) | ● (en Next) |
| **Workers / cola durable** | ○ | ● | ◐ | ○ (Talon alpha) | ◐ | ○ | ● | ● |
| **Orquestación multiagente** | ◐ (topología decorativa) | ● | ● | ● (subagentes) | ◐ (profundidad 2) | ○ | ● | ◐ (profundidad 1) |
| **Context engineering** | ◐ (ranking) | ◐ (lossy) | ● (checkpoint 9 secciones) | ● (offload, pre-flight) | ◐ | ● (DAG) | ◐ (delega) | ◐ (resumen lossy) |
| **Memoria longitudinal** | ○ | ◐ (MEMORY.md 2.2k) | ● (5 tiers + provenance) | ○ | ◐ (git-versioned) | ◐ (conversación) | ○ (experimental) | ○ (conversación) |
| **Metacognición** | ○ | ◐ (curator) | ◐ | ◐ (rubric) | ◐ (dreaming) | ○ | ○ | ◐ (v0.1) |
| **Gobernanza / presupuestos** | ○ | ◐ (iteraciones) | ◐ (quotas observacionales) | ○ | ◐ (USD/run) | ◐ (spend guard) | ◐ (EE para RBAC) | **●** (reserva + liquidación) |
| **Telemetría / provenance** | ◐ (auto-reportada) | ● (hooks por request) | ● (audit ledger) | ◐ (LangSmith) | ◐ | ◐ | ◐ | ◐ |
| **Persistencia / integraciones** | ◐ (JSON) | ● (SQLite) | ● (SQLite + storage) | ◐ (LangGraph store) | ◐ (archivos) | ● (SQLite) | ● (Postgres) | **●** (Convex) |
| **Modos de ejecución** | SDK + proxy + MCP | CLI/TUI/gateway/API/ACP/cron | Gateway/CLI/TUI/nodes | librería + CLI | TUI + App Server | plugin | CLI/API/routines | API + worker + runner |
| **Librería embebible** | ● | ◐ | ○ | ● (Python) | ○ | ○ | ○ | ○ |
| **Multi-tenant** | ○ | ○ | ○ | ○ | ○ (cloud) | ○ | ◐ (companies) | ● |
| **Bitemporal** | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |

**Lectura:** Avril ya está por delante en gobernanza y tenancy; está por detrás en **contexto recuperable**, **memoria longitudinal** y **provenance**. La estrategia correcta no es "adoptar un framework", es **importar los patrones de contexto (lossless-claw + deepagents + openclaw) y conservar la gobernanza propia**.

---

## 3. Licencias y coste de mantenimiento

| Proyecto | Licencia | Obligaciones | Riesgo de mantenimiento | Riesgo estratégico |
|---|---|---|---|---|
| RootRouter | MIT | Aviso de copyright | **Alto**: 1 mantenedor, 0 releases, beta | Medio: capas enterprise reservadas como propietarias |
| hermes-agent | MIT + addendum OAuth | Aviso; no reusar credenciales Nous/Google | Alto: ~56k issues, ritmo diario | Bajo |
| openclaw | MIT | Aviso | Medio-alto: repo 23 GB, ritmo diario | Bajo (Foundation) |
| deepagents | MIT | Aviso | Alto: 24 releases/mes, API 0.x | Bajo (LangChain ecosystem) |
| letta V1 | Apache-2.0 | Aviso + patentes | **N/A: retirado** | **Alto si se usa** |
| letta-code | Apache-2.0 | Aviso | Alto: 67 versiones/mes | Medio (estado en archivos/nube) |
| lossless-claw | MIT | Aviso | Medio: 1 mantenedor principal, 297 issues | Bajo |
| paperclip | MIT (EE aparte) | Aviso | Alto: 6.9k issues, churn diario, telemetría ON | Medio: frontera EE móvil |
| Neo4j Community | **GPLv3** | Copyleft si se distribuye el binario modificado; uso como servicio separado es viable | Medio | Licencia a revisar por legal |
| Neo4j Enterprise / Aura | Comercial | Contrato | Bajo | Coste |

**Regla de decisión propuesta:**

1. **Dependencia directa**: solo con licencia permisiva, API estable y superficie pequeña. Hoy el único candidato real es el **selector de RootRouter**, y la decisión aprobada (ADR-0001) es **consumirlo como servicio externo**, no vendorizarlo ni copiarlo: el acoplamiento se resuelve con un puerto, no con una copia.
2. **Adaptación de algoritmos**: MIT permite copiar/portar con aviso. Candidatos: DAG de summaries, checkpoint de 9 secciones, offload a artefactos, escalera de compactación, gates de riesgo de command execution.
3. **Referencia conceptual**: todo lo demás. Documentar el patrón y citar la fuente; no copiar código de proyectos con acoplamiento de host.

---

## 4. Qué conservar, modularizar, reutilizar, adaptar, construir

Esta tabla es la respuesta corta al entregable 4; la versión detallada, con archivos y esfuerzo, está en `04-matriz-conservar-reutilizar.md`.

| Decisión | Elementos | Fuente |
|---|---|---|
| **Conservar** | Cola durable, misiones/presupuesto, propuestas/aprobaciones, checkpoints, RBAC + scopes, contratos de arnés, catálogo de tools, Blueprint con confianza, telemetría Convex | Avril |
| **Modularizar** | Turno (kernel), ejecutor de tools (por dominio), cliente Convex (tipado), worker (paquete), memoria (interfaz `ContextEngine`) | Avril |
| **Reutilizar (externo)** | Selección MMR con presupuesto, vía `ContextSelectionProvider` | RootRouter como servicio independiente (sin copia) |
| **Adaptar** | Modelo de datos de compactación con DAG y punteros; checkpoint de 9 secciones; offload a artefactos; escalera de 3 niveles; protocolo run/eventos (`/v1/runs`); fencing `runtime_epoch` + admissions `unknown`; wake queue con coalescing | lossless-claw, openclaw, deepagents, hermes, paperclip |
| **Construir** | Bitemporalidad; provenance elemental con hash; grafos de contexto (Repo/Interaction/Topology/Domain); benchmark longitudinal; política declarativa evaluable; runtime portable (CLI/daemon/API/eventos/scheduler/librería) | Nadie lo tiene |

---

## 5. Lo que no hay que copiar (lista negra)

1. **Monolitos**: todos empaquetan CLI, gateway, tools y UI en el mismo árbol. Avril necesita el core como paquete sin transporte.
2. **Plugins in-process sin sandbox**: openclaw y paperclip lo declaran explícitamente; para enterprise es un riesgo de cadena de suministro.
3. **Cero tenancy en OSS**: deepagents, letta-code y openclaw no la tienen; Avril sí, y es una ventaja que no debe diluirse adoptando su modelo.
4. **Compactación que borra**: Letta V1 elimina del contexto (aunque persiste); Avril ya tiene el principio correcto (historial intocable) y debe mantenerlo.
5. **Telemetría por defecto a un tercero**: paperclip (PostHog) y RootRouter (Celo) sacan métricas fuera del tenant. Inaceptable en un DPA empresarial.
6. **Observabilidad confundida con presupuesto**: ninguno tiene cortacircuitos duro por tenant/proceso; algunos solo reportan.
7. **"Verificable" sin hash**: telemetría on-chain auto-reportada no prueba nada.
8. **SDK marcado experimental como contrato de producto**: paperclip PRP `0.0.0`, openclaw plugin SDK experimental, deepagents Beta.

---

## 6. Conclusión comparativa

1. **El loop no es el problema.** Hay al menos cuatro implementaciones de calidad (hermes, openclaw, deepagents, letta-code). Copiar el de cualquiera sería un error por acoplamiento.
2. **El contexto sí es el problema, y hay dos diseños maduros que lo resuelven**: el DAG con punteros de lossless-claw (retención + navegación) y la compactación como vista con offload de deepagents. Ambos son MIT y portables como algoritmo.
3. **La gobernanza es el hueco del mercado y la ventaja de Avril.** Ninguno tiene presupuesto autorizado con reserva, liquidación, estado incierto y aprobación de un solo uso. Eso no se compra: se conserva.
4. **La longitudinalidad no la resuelve nadie.** paperclip la aborda como plano de control, AgingBench como objeto de medición; nadie tiene un modelo de *proceso* con obligaciones, vigencia y cierre.
5. **RootRouter es un activo interno, no un proveedor.** Tratarlo como dependencia externa sería un error de gobierno; tratarlo como semilla de la capa de grafo es una oportunidad.
