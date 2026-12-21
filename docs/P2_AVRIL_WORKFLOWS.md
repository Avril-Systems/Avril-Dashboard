# P2 — Avril Workflows

**Estado:** propuesta para revisión. **Sin código implementado.** Sin cambios de schema, sin migraciones, sin deploy.
**Fecha:** 2026-12-05 · **Rama de referencia:** `feat/progressive-onboarding` (SDD de chat/orquestación en curso)
**Objetivo:** motor de workflows agénticos reutilizable, inspirado en n8n, integrado con la infraestructura existente (Avril Data, Agent Harness, worker reactivo, Extensions, misiones/presupuesto, RBAC).
**Primer caso de uso:** producción multimedia con Venice AI.

> **Nota de nomenclatura.** `P2` ya está ocupado por `docs/P2_AVRIL_INTEGRATIONS.md` (registro de capacidades/MCP). El archivo se entrega con el nombre pedido, pero en el roadmap conviene renombrar esta fase a **P4 — Avril Workflows** para no romper las referencias existentes (`P1` Data, `P2` Integrations, `P3` Multi-Agent). El contenido no cambia por el nombre.

---

## 0. Resumen para revisión (60 segundos)

1. **No se construye otro runtime.** El motor se monta sobre `harnessActivities` (cola durable con claim atómico, lease y recuperación), `agentMissions` (presupuesto), `extensions` (capacidades), `_storage` + `data*` (datos) y el Agent Harness (`runAgentTurn`) para los pasos agénticos.
2. **Cuatro tablas nuevas**, ninguna es una cola ni un almacén paralelo:
   - `workflows` — definición versionada e inmutable (grafo de nodos).
   - `workflowRuns` — una ejecución, su estado, su presupuesto y su idempotencia.
   - `workflowSteps` — estado por nodo: intento, claim, aprobación, costo, resultado.
   - `assets` — bytes y metadatos de imagen/video/audio (dependencia **Assets**; hoy no existe ninguna entidad de archivo).
3. **Un activity key nuevo** (`workflow_step`) y **un adaptador** en el worker. El resto del worker no cambia: cada paso es una actividad reclamada, con lease y recuperación ya existentes.
4. **Ejecución determinista y agéntica en el mismo grafo**: nodos deterministas (`transform`, `condition`, `approval`, `wait`, `end`), nodos externos (`capability`, `media.image`) y `agent` (acotado por cápsula, presupuesto y esquema de salida; el modelo nunca edita el grafo).
5. **Corte vertical M0:** brief → validación → presupuesto/estimación → aprobación si supera umbral → generación de N imágenes en Venice → `assets` con sha256 → run completado con costo y trazas. Sin video, sin triggers programados, sin editor visual.

**Decisiones que necesito de Gerry (detalle en §15):** nomenclatura P2/P4; rama y momento de aterrizaje respecto del SDD; lane de ejecución; rol mínimo para iniciar/aprobar; clave Venice de plataforma vs. BYOK.

---

## 1. Decisión ejecutiva

### 1.1 Qué se propone

Un **motor de workflows** que compone pasos deterministas y pasos agénticos sobre la infraestructura que ya funciona, con estas garantías:

| Requisito | Cómo se cumple |
|---|---|
| Workflows deterministas | Definición versionada en datos (no código), expresiones sin `eval`, función pura `advance()` que decide el siguiente nodo. Mismo input + mismos resultados ⇒ mismo plan de ejecución. |
| Workflows agénticos | Nodo `agent` que invoca el Agent Harness existente con cápsula, tools, presupuesto, checkpoint y chat de run aislado. Salida validada contra JSON Schema. |
| Ejecución asíncrona persistente | Cada nodo es una fila `workflowSteps` + una actividad en `harnessActivities`. Si el worker muere, la actividad se bloquea y el run se reconcilia; no se pierde ni se duplica trabajo. |
| Condiciones | Nodo `condition` con operadores whitelisteados (`eq`, `ne`, `gt`, `in`, `contains`, `truthy`, `length`); aristas `on: success \| error \| true \| false`. |
| Herramientas | Nodo `capability` que reutiliza `decideExtensionInvocation` (sesión + agente + asignación + tool permitida) y ejecuta MCP vía `connectMcp`/`callTool`. Escrituras ⇒ aprobación previa. |
| Aprobaciones | Estado `waiting_approval` en el paso y el run; decisión humana con identidad, rol y motivo; sin llamada externa antes de aprobar. |
| Reintentos seguros | Claim atómico por `(runId, nodeId, attempt)`; política por nodo (`maxAttempts`, backoff, códigos reintentables); side effects con clave idempotente; lo ambiguo se bloquea, no se reintenta a ciegas. |
| Trazabilidad | `workflowSteps` (input/output/actor/costo), `orchestratorEvents` (`workflow.*`), `assets` con `sha256`, y vínculo a actividad/run/misión. |
| Control de costos | Presupuesto en tokens **y USD** por run y por paso: reserva atómica antes de la llamada, liquidación con el costo real, tope duro y estados honestos (`exhausted`, `pricing_missing`). |

### 1.2 Qué NO se propone

- Un segundo worker, una segunda cola, otro modelo de runs ni otro almacén de estado.
- Un canvas visual tipo n8n en la V1 (la definición se edita como JSON validado; el canvas es F3).
- Exactly-once universal con proveedores externos. Venice no ofrece clave de idempotencia: se garantiza **at-least-once acotado + efectos idempotentes propios** y se bloquea lo ambiguo.
- Recurrencia/eventos externos por webhook en M0 (ver §11 Triggers).
- Multi-hop de agentes dentro de un workflow (profundidad 1, igual que P3.0).
- Compensaciones tipo saga en M0. Un nodo que falla no revierte los anteriores; el run queda con resultado parcial explícito.

### 1.3 Cifras de la propuesta

```text
Tablas nuevas .................. 4   (workflows, workflowRuns, workflowSteps, assets)
Tablas existentes modificadas .. 3   (agentMissions +USD, orchestratorEvents +eventos, chats +runOfWorkflowId en F1)
Activity keys nuevas ........... 1   (workflow_step)
Módulos de lógica nuevos ....... 13  (definition, expressions, engine, pricing, runner, 7 ejecutores, provider)
Archivos nuevos totales ........ ~20 (lógica + convex/workflows + 6 rutas + 1 panel + 3 checks)
Dependencias nuevas de runtime . 0   (sin librerías; fetch nativo y Convex scheduler)
```

---

## 2. Dependencias con el SDD en curso

El repositorio tiene un SDD activo (`docs/SDD_CHAT_ORCHESTRATION.md`, rama `feat/progressive-onboarding`, slices S0–S1 cerrados, **S2 pendiente**). Este documento **no puede aterrizar dentro de ese SDD**: su alcance excluye explícitamente “nuevos workflows de negocio”. Por lo tanto es un track separado que **depende** de que el SDD cierre ciertas garantías.

### 2.1 Matriz de dependencia

| # | Dependencia del SDD | Archivos calientes | Estado | Por qué la necesitamos | Riesgo si no está |
|---|---|---|---|---|---|
| D1 | **Aislamiento de run** (`runOfDelegationId`, contexto por `delegationId`) | `convex/serverAgentChats.ts`, `chats`, `app/api/chat/respond/route.ts` | **S1 PASS** | El nodo `agent` necesita un contexto propio por run; reutilizamos el patrón, no el chat humano. | Contaminación de contexto entre runs y con la conversación humana. |
| D2 | **Integridad de actividad y cierre** (claim concurrente, terminales idempotentes, settlement en fallos, spawn) | `convex/agentDelegations.ts`, `convex/serverOrchestration.ts`, `convex/lib/harnessActivities.ts`, `script/harness-worker.mjs`, `script/harness-activity-adapters.mjs` | **S2 pendiente** | Nuestro paso es una actividad: si el cierre no es idempotente ni tolera redelivery, el motor duplica pasos o deja runs colgados. Además, S2 ya está introduciendo `agent_delegate_turn` en `SYSTEM_ACTIVITY_KEYS`/`SYSTEM_ACTIVITY_DEFS`: **`workflow_step` debe añadirse al mismo mapa después de S2**, no en paralelo. | Doble ejecución de un paso pagado; runs bloqueados sin reconciliación; conflicto directo en el archivo del catálogo. |
| D3 | **Coordinación observable** (estados en superficies existentes, sin pantallas nuevas) | `agentDelegations`, Office | **S3 pendiente** | El panel de Workflows debe seguir el mismo patrón visual y de polling que Misiones/Delegaciones. | UI paralela, deuda visual y duplicación. |
| D4 | **Contrato de misión/presupuesto** (reserva atómica, consumo idempotente por `turnId`, settlement) | `convex/agentMissions.ts`, `src/modules/memory/budget.ts` | Implementado (P3.1) + S2 cierra huecos | El run necesita un sobre de presupuesto que el modelo no pueda ampliar. | Costos sin tope, overspend silencioso. |
| D5 | **Propuestas y confirmación** (`agentToolProposals`) | `convex/serverAgentChats.ts` | Implementado | Es el precedente de aprobación con claim atómico. No lo reutilizamos para pasos (está atado a chat), pero sí su semántica. | Reinventar aprobaciones sin claim. |

### 2.2 Reglas de convivencia (obligatorias para la implementación)

1. **No tocar archivos del SDD mientras S2/S3 estén en vuelo.** La implementación de M0 empieza sólo con el commit de S2 en verde, sobre una rama nueva `feat/avril-workflows` rebasada.
2. **Cambios aditivos y mínimos** en archivos compartidos:
   - `convex/schema.ts`: 4 tablas + 1 índice en `chats` + 3 campos opcionales en `agentMissions` + literales nuevos en `orchestratorEvents.eventType`. Nada se renombra ni se elimina.
   - `convex/lib/harnessActivities.ts`: una entrada en `SYSTEM_ACTIVITY_KEYS` y otra en `SYSTEM_ACTIVITY_DEFS` (`workflow_step`). Es el mismo patrón que S2 acaba de usar para `agent_delegate_turn`; por eso se aplica **después** de S2.
   - `script/harness-worker.mjs` / `script/harness-activity-adapters.mjs`: **una** entrada de registro. Si el archivo sigue caliente, el adaptador vive en un archivo nuevo y se importa con una línea.
3. **Sin cambios de semántica** en `claimNextHarnessActivity`, `completeHarnessActivity` ni `requeueExpiredActivities`. Si hace falta un carril nuevo, se decide aparte (§15 D2).
4. **Un solo dueño de `harnessActivities`.** El motor no escribe estados de actividad por fuera de las mutaciones existentes, salvo el cierre explícito de un paso (con la misma idempotencia).
5. **Verificación compartida.** Antes de commit, correr los checks del SDD (`harness:delegation:check`, `worker:reactive:check`, `chat:isolation:check`) además de los propios.

### 2.3 Lo que el SDD no nos da (y asumimos nosotros)

- No hay DAG, ni pasos, ni joins, ni política de reintentos por nodo, ni timers, ni cancelación general, ni aprobación de actividades (§3).
- No hay presupuesto en USD ni precio por modelo.
- No hay entidad de archivo binario.
- No hay entrada de ejecución server-side sin chat para capacidades.

---

## 3. Auditoría: qué existe y qué se reutiliza

Auditoría hecha sobre el árbol de trabajo actual (incluye los cambios sin commitear del SDD: S1 cerrado y S2 en curso). Se resume lo que condiciona el diseño; no es un inventario completo.

### 3.1 Cola y worker (`harnessActivities`)

| Hecho verificado | Consecuencia para el motor |
|---|---|
| Estados `queued/running/completed/failed/blocked/cancelled`; claim atómico por `(tenantId, executionHarnessType)`; `attempt` incrementa en cada claim | Reutilizable tal cual: **un paso = una actividad**. |
| `executionHarnessType` debe ser uno de los **4 arneses** (`isHarnessType` en el claim) | En M0 el workflow declara un `lane` existente; un carril `workflow` dedicado es F2 (§15 D2). |
| Lease 10 min (30 min para `agent_delegate_turn`); sin `notBefore`; sin timers; `convex/crons.ts` vacío | Los pasos deben ser cortos; las esperas usan `ctx.scheduler.runAfter` de Convex. |
| Recuperación **sólo** para `READ_ONLY_ACTIVITY_KEYS`; el resto pasa a `blocked` y es terminal | Correcto para nosotros: un paso con efecto externo pagado **no** se reintenta solo. Añadimos reconciliación explícita. |
| `attempt` es contador, no política: no hay `maxAttempts` ni backoff | El motor implementa la política por nodo; la actividad es sólo el sobre. |
| No existe `cancelHarnessActivity` ni reanudación de `blocked` | El motor añade cancelación y reconciliación propias (`convex/workflows.ts`). |
| Input ≤ 32 KB, resultado ≤ 300 KB, error ≤ 2 KB | La actividad sólo lleva `{runId, nodeId, attempt}`; el estado vive en `workflowSteps`. |
| No hay aprobaciones en el flujo de actividades | Aprobación a nivel de paso + run. |
| El worker es un registro `activity → adapter`, uno por lane, secuencial; `ctx.signal` es `undefined` | Añadir un adaptador es barato; la cancelación en vuelo no existe (se documenta). |
| S2 está migrando `SYSTEM_ACTIVITY_DEF` a `SYSTEM_ACTIVITY_DEFS` (mapa por clave) para `agent_delegate_turn` | Añadir `workflow_step` es una entrada de dos líneas en ese mapa + una función en `ACTIVITY_ADAPTERS`. |
| Autenticación: un secreto compartido (`CONVEX_SERVER_SECRET`) en los argumentos | El paso se ejecuta en una ruta Next con secreto dedicado; nunca desde el navegador. |

### 3.2 Capacidades (`extensions` / `agentExtensionAssignments`)

- La política es una función pura y completa: `decideExtensionInvocation` valida organización, sesión, agente, extensión, asignación, `allowedTools`, endpoint y `write ⇒ requiresProposal`.
- **Las tools `write` no se ejecutan hoy**: se rechazan en el encolado con `write_requires_proposal` y no existe el camino de aprobación para extensions. `requiresHumanApproval` **no se lee en ejecución**.
- Las propuestas (`agentToolProposals`) están atadas a `chatId`/`sessionId`/`agentKey` y a `chat.kind='agent'`; no sirven para un paso sin chat.
- No hay gestor de secretos por organización: `credentialRef` es un nombre de variable de entorno global; el worker rechaza `authMode='api_key'`.
- No hay entry point server-side sin chat para ejecutar una tool.

### 3.3 Avril Data

- 5 tablas, colecciones tipadas, dedup por clave compuesta, `dataEvents` con diffs (2 KB), `dataMetrics`, procedencia.
- **Sin idempotencia** en escrituras; `upsert` re-aplica y vuelve a emitir evento.
- `values` es JSON puro: **no admite binarios**; tope 64 KB por registro; 8 campos indexados; sin `storageId` resoluble.
- `dataCollections` no se puede alterar después de crear; no hay historial de esquema.
- Lecturas de agente limitadas por `agentAccess`, pero sin scoping por fila.

### 3.4 Assets/artefactos

- Único camino binario: `agentToolCalls.resultStorageId` + `convex/artifacts.ts` (`ctx.storage.generateUploadUrl()`), con sha256/bytes/preview, atado a chat/sesión/agente y **sólo texto**.
- No hay `storage.getUrl`, ni borrado, ni TTL, ni MIME, ni límite de tamaño, ni UI que lea un artefacto.
- Conclusión: sirve de patrón, no de entidad. Hace falta `assets`.

### 3.5 Presupuesto y misiones

- `agentMissions` (tokens) + `agentMissionUsage` (ledger) + `inferenceUsage` (telemetría por llamada).
- Reserva atómica en `createAgentDelegationServer`; consumo idempotente por `(missionId, turnId)`; settlement idempotente por `settledAt`.
- **Sólo tokens se aplican.** `costUsd` se calcula con un precio único de despliegue (`INFERENCE_COST_*`) y no se usa como tope. No hay precio por modelo, ni moneda, ni presupuesto USD.
- `createAgentMissionServer` exige rol `admin` y que el `parentAgentKey` exista en la sesión.

### 3.6 Venice AI

- **Sólo `chat/completions`**, en cuatro implementaciones casi duplicadas (`app/api/chat/respond/route.ts`, `app/api/chat/folder-profile-prompt/route.ts`, `convex/lib/venice.ts`, `src/lib/inference.ts`).
- Clave sólo por entorno (`VENICE_INFERENCE_KEY` / `VENICE_ADMIN_KEY`), server-side; sin clave por organización. Sin allow-list de modelos ni mapa de capacidades. Sin rate limit ni semáforo. Timeout 60 s en las rutas; `convex/lib/venice.ts` sin timeout.
- **No existe generación de imagen/video/audio en el repositorio.** El seam natural es `src/lib/inference.ts` (transporte) y un adaptador nuevo de proveedor.
- Los endpoints de media de Venice (imagen síncrona; video/audio probablemente asíncronos con cola) **no están verificados contra la documentación**: el adaptador debe ser configurable y tratar el modo asíncrono como caso de primera clase.

### 3.7 Contratos de arneses

- `convex/lib/harnessContracts.ts` declara, en código y con `CONTRACT_VERSION = 1`, el contrato canónico de los 4 arneses: responsabilidad, dominios, conocimiento base, capacidades (`implemented | connectable | not_connected`), entradas, actividades con requisitos y reglas dinámicas por intención.
- El motor de preparación (`src/modules/harness/readiness.ts` + `readinessServer.ts`) traduce Blueprint + capacidades asignadas + intenciones a estados verificables: `startable`, `startable_with_caveats`, `demo_only`, `needs_research`, `needs_human`, `not_triggered`.
- **Qué aporta a Workflows:** (a) un nodo `agent`/`capability` puede consultar la preparación y convertir un `needs_human`/`not_connected` en una aprobación o en un fallo explícito, nunca en una ejecución simulada; (b) el `lane` de un workflow debe ser un arnés real (`HarnessKey`), no una etiqueta libre; (c) una actividad referenciada por un workflow se valida contra el catálogo (`isActivityForHarness`), no contra el contrato.
- **Qué no aporta:** el contrato describe *qué puede hacer un arnés*, no *cómo se encadena un grafo*. No sustituye a `workflows.definition` y no se edita desde UI. Los contratos y el catálogo de actividades son código versionado: un workflow no puede inventar actividades ni capacidades `not_connected`.

### 3.8 RBAC y multi-tenancy

- Roles `owner > admin > operator > viewer`, resueltos en servidor desde la wallet/membership; nunca desde el cliente.
- `requireOrgRole` en las mutaciones; las rutas Next exigen sesión con organización.
- La cola es **single-tenant** (`TENANT_ID`/`WORKSPACE_ID` por entorno): el aislamiento por organización debe re-validarse en la fila del run.

### 3.9 Mapa de reutilización

| Pieza existente | Uso en Workflows | Cambio |
|---|---|---|
| `harnessActivities` + claim/lease/recovery | Cola y sobre durable de cada paso | 1 activity key + 1 adaptador |
| `orchestratorEvents` | Event log del run y de los pasos | + literales `workflow.*` |
| `agentMissions` / `agentMissionUsage` | Sobre de presupuesto del run y ledger por paso | + 3 campos USD + reserva/settlement por paso |
| `extensions` + `decideExtensionInvocation` + `mcpClient` | Nodo `capability` | Reutilización directa + ejecución server-side |
| `agentToolProposals` | **No** se reutiliza para pasos | — |
| `runAgentTurn` + chat de run (patrón P3.2) | Nodo `agent` | + `chats.runOfWorkflowId` (F1) |
| `convex/artifacts.ts` (patrón `_storage`) | Bytes de media | `assets` + ruta autenticada |
| `dataRecords` / `dataCollections` | Registro de resultados y catálogo de assets (referencias) | Reutilización directa |
| `auditLogs` | Decisiones de aprobación y cambios de definición | Reutilización directa |
| `ctx.scheduler` (Convex) | Esperas, backoff, polling asíncrono | Sin infraestructura nueva |
| Office (paneles Misiones/Delegaciones) | Panel Workflows | 1 componente nuevo |
| `inferenceUsage` | Costo/tokens de nodos `agent` | Reutilización directa |

---

## 4. Modelo conceptual

### 4.1 Entidades

```text
Workflow (definición, versionada)
  └─ WorkflowRun (una ejecución concreta, presupuesto y estado)
       └─ WorkflowStep (un nodo ejecutado; intento, claim, costo, resultado)
            └─ Asset (bytes producidos: imagen/video/audio)
```

- **Workflow**: `key` estable + `version` incremental. Una versión `active` es **inmutable**; editarla crea una versión nueva en `draft`. Un run siempre apunta a una versión concreta.
- **WorkflowRun**: identidad de ejecución. Agrupa pasos, presupuesto, actor, trigger, resultado y costo. Es el `runId` que aparece en `orchestratorEvents` y en `harnessActivities.runId`.
- **WorkflowStep**: identidad `(runId, nodeId, attempt)`. Es la unidad de claim, reintento y costo. Su resultado es la única fuente de verdad para avanzar el grafo.
- **Asset**: bytes en `_storage` + metadatos. Sobrevive al run y es referenciable desde Data y desde la UI.

### 4.2 Determinista vs. agéntico

| | Determinista | Agéntico |
|---|---|---|
| Nodos | `transform`, `condition`, `approval`, `wait`, `capability`, `media.*`, `end` | `agent` |
| Control | Grafo + expresiones whitelisteadas | Cápsula + objetivo + esquema de salida |
| Repetibilidad | Igual input ⇒ mismo camino (salvo fallo externo) | Contenido variable; **estructura** determinista |
| Límites | `timeoutMs`, `maxAttempts`, presupuesto del paso | `budgetTokens`, tools asignadas, profundidad 1 |
| Prohibido | `eval`, acceso a env, fetch arbitrario | Editar el grafo, ampliar presupuesto, aprobar, delegar |

La regla dura: **el agente produce contenido, nunca decide el grafo ni el gasto.** El grafo sólo avanza por la función pura `advance()` sobre resultados validados.

### 4.3 Contrato de ejecución (resumen)

```text
start(run)            → valida input, crea misión, encola el primer paso
worker claim          → actividad workflow_step (runId, nodeId, attempt)
step route            → claim del paso (atómico) → ejecuta → completeWorkflowStep
completeWorkflowStep  → escribe resultado/costo → advance() → encola siguientes o cierra run
cierre del run        → liquida misión, emite workflow.run.completed|failed
```

---

## 5. Modelo de datos

### 5.1 Tabla nueva: `workflows`

```ts
workflows: defineTable({
  organizationId: v.id('organizations'),
  key: v.string(),              // ^[a-z][a-z0-9_-]{2,60}$
  version: v.number(),          // 1..N, inmutable
  name: v.string(),
  description: v.optional(v.string()),
  status: v.union(v.literal('draft'), v.literal('active'), v.literal('archived')),
  lane: v.string(),             // carril de ejecución (de HARNESS_TYPES en M0)
  definition: v.any(),          // { nodes: WorkflowNode[], edges: WorkflowEdge[], settings }
  inputSchema: v.any(),         // JSON Schema del input del run
  budgetPolicy: v.object({
    maxTokens: v.optional(v.number()),
    maxCostUsd: v.optional(v.number()),
    requireApprovalAboveUsd: v.optional(v.number()),
    maxSteps: v.optional(v.number()),
  }),
  createdBy: v.string(),
  createdAt: v.string(),
  activatedAt: v.optional(v.string()),
})
  .index('by_org_key_version', ['organizationId', 'key', 'version'])
  .index('by_org_status', ['organizationId', 'status']);
```

Reglas: una sola versión `active` por `(organizationId, key)` — se verifica en la mutación de activación, igual que `organizations.blueprintId` ancla la unicidad del Blueprint; no hay índice único nativo en Convex.

### 5.2 Tabla nueva: `workflowRuns`

```ts
workflowRuns: defineTable({
  organizationId: v.id('organizations'),
  sessionId: v.id('orchestrationSessions'),   // M0: todo run nace en una sesión
  workflowId: v.id('workflows'),              // versión exacta
  workflowKey: v.string(),
  workflowVersion: v.number(),
  status: v.union(
    v.literal('queued'), v.literal('running'), v.literal('waiting_approval'),
    v.literal('paused'), v.literal('completed'), v.literal('failed'),
    v.literal('cancelled'), v.literal('blocked'),
  ),
  trigger: v.object({
    kind: v.union(v.literal('manual'), v.literal('agent'), v.literal('event'), v.literal('schedule')),
    ref: v.optional(v.string()),
    actorAddress: v.string(),
    role: v.string(),
  }),
  input: v.any(),
  output: v.optional(v.any()),
  error: v.optional(v.string()),
  errorCode: v.optional(v.string()),
  idempotencyKey: v.string(),                 // único por organización
  correlationId: v.string(),
  missionId: v.id('agentMissions'),           // sobre de presupuesto
  agentKey: v.string(),                       // identidad de ejecución para capacidades/agente
  lane: v.string(),
  stepsTotal: v.number(),
  stepsCompleted: v.number(),
  stepsFailed: v.number(),
  costUsd: v.number(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  cancelRequestedAt: v.optional(v.string()),
  pausedAt: v.optional(v.string()),
  startedAt: v.optional(v.string()),
  finishedAt: v.optional(v.string()),
  createdAt: v.string(),
  updatedAt: v.string(),
})
  .index('by_org_createdAt', ['organizationId', 'createdAt'])
  .index('by_session_createdAt', ['sessionId', 'createdAt'])
  .index('by_org_idempotency', ['organizationId', 'idempotencyKey'])
  .index('by_status', ['status'])
  .index('by_mission', ['missionId']);
```

### 5.3 Tabla nueva: `workflowSteps`

```ts
workflowSteps: defineTable({
  organizationId: v.id('organizations'),
  runId: v.id('workflowRuns'),
  nodeId: v.string(),
  nodeType: v.string(),                 // transform | condition | agent | capability | media.image | approval | wait | end
  attempt: v.number(),                  // 1..maxAttempts
  status: v.union(
    v.literal('pending'), v.literal('queued'), v.literal('running'),
    v.literal('waiting_approval'), v.literal('completed'), v.literal('failed'),
    v.literal('skipped'), v.literal('cancelled'), v.literal('blocked'),
  ),
  input: v.any(),
  output: v.optional(v.any()),
  error: v.optional(v.string()),
  errorCode: v.optional(v.string()),
  retryable: v.optional(v.boolean()),
  activityId: v.optional(v.string()),
  idempotencyKey: v.string(),           // runId:nodeId:attempt
  approval: v.optional(v.object({
    requestedAt: v.string(),
    expiresAt: v.number(),
    decidedAt: v.optional(v.string()),
    decision: v.optional(v.union(v.literal('approved'), v.literal('rejected'))),
    decidedBy: v.optional(v.string()),
    decidedByRole: v.optional(v.string()),
    reason: v.optional(v.string()),
  })),
  provider: v.optional(v.string()),     // venice
  providerModel: v.optional(v.string()),
  providerJobId: v.optional(v.string()),
  assetIds: v.optional(v.array(v.id('assets'))),
  costUsd: v.optional(v.number()),
  costEstimated: v.optional(v.boolean()),
  inputTokens: v.optional(v.number()),
  outputTokens: v.optional(v.number()),
  leaseExpiresAt: v.optional(v.number()),
  startedAt: v.optional(v.string()),
  finishedAt: v.optional(v.string()),
  createdAt: v.string(),
  updatedAt: v.string(),
})
  .index('by_run_createdAt', ['runId', 'createdAt'])
  .index('by_run_node', ['runId', 'nodeId'])
  .index('by_status', ['status'])
  .index('by_activity', ['activityId']);
```

### 5.4 Tabla nueva: `assets` (dependencia Assets)

```ts
assets: defineTable({
  organizationId: v.id('organizations'),
  storageId: v.id('_storage'),
  sha256: v.string(),
  kind: v.union(v.literal('image'), v.literal('video'), v.literal('audio'), v.literal('document')),
  mimeType: v.string(),                 // allowlist: image/png, image/jpeg, image/webp, video/mp4, audio/mpeg
  bytes: v.number(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  durationMs: v.optional(v.number()),
  provider: v.optional(v.string()),
  model: v.optional(v.string()),
  prompt: v.optional(v.string()),
  params: v.optional(v.any()),
  source: v.object({
    kind: v.union(v.literal('workflow'), v.literal('tool'), v.literal('upload')),
    runId: v.optional(v.id('workflowRuns')),
    stepId: v.optional(v.id('workflowSteps')),
    agentKey: v.optional(v.string()),
  }),
  status: v.union(v.literal('ready'), v.literal('deleted')),
  createdBy: v.string(),
  createdAt: v.string(),
})
  .index('by_org_createdAt', ['organizationId', 'createdAt'])
  .index('by_org_sha256', ['organizationId', 'sha256'])
  .index('by_run', ['source.runId']);
```

### 5.5 Cambios aditivos en tablas existentes

| Tabla | Campo | Motivo |
|---|---|---|
| `agentMissions` | `authorizedBudgetUsd?`, `reservedUsd?`, `consumedUsd?` | Tope en USD para media; los tokens no expresan el costo de una imagen. |
| `orchestratorEvents.eventType` | `workflow.run.started/completed/failed/cancelled/paused/resumed`, `workflow.step.started/completed/failed/blocked`, `workflow.step.approval_requested/approved/rejected`, `workflow.run.reconciled` | Trazabilidad en el log existente, sin tabla nueva. |
| `chats` (F1) | `runOfWorkflowId?` + índice `by_run_workflow` | Chat operativo por run para el nodo `agent`, espejo exacto de `runOfDelegationId` (S1). |
| `agentToolCalls` (F2) | `assetId?` | Vincular un artefacto de agente a `assets`; opcional. |

### 5.6 Por qué cuatro tablas y no menos

| Alternativa | Por qué se rechaza |
|---|---|
| Guardar runs/pasos en `dataRecords` | Sin idempotencia ni claim; 64 KB por registro; sin `storageId` resoluble; sin máquina de estados ni lease; purga sin cascada. Sirve para **resultados de negocio**, no para estado de ejecución. |
| Guardar pasos sólo en `harnessActivities` | El resultado se limita a 300 KB, `blocked` es terminal, no hay `waiting_approval`, no hay costo/intento por nodo ni join determinista. Sería un motor sin estado propio y sin auditoría de aprobación. |
| Guardar definiciones en `extensions` (`type:'workflow'`) | `extensions.tools[]` tiene forma fija y `config` no se valida; la asignación es por agente/sesión, no por organización; la inmutabilidad versionada contaminaría el registro de capacidades. |
| Un run = una actividad diferida (patrón `agent_delegate_turn`) | Un fallo re-ejecutaría el run completo; sin idempotencia por paso; la actividad bloquea un carril durante toda la ejecución; el lease máximo es 1 h. |
| Aprobaciones en `agentToolProposals` | Requiere `chatId` con `kind='agent'` y un `agentKey` real; un paso no es un turno de chat. Añadir campos al proposal lo convertiría en dos cosas a la vez. |

`assets` es la única tabla que no es “del motor”: es la dependencia **Assets** que el caso multimedia exige. Sin ella, los bytes no tienen MIME, tamaño, hash, procedencia ni forma de servirse con control de acceso.

---

## 6. Motor de ejecución

### 6.1 Inicio del run

`POST /api/orchestration/workflows/runs` (sesión + organización) → `startWorkflowRunServer`:

1. **RBAC:** `operator` o superior. `viewer` sólo lectura. Org de la sesión == org del workflow.
2. **Definición:** resuelve la versión `active` de `(org, key)`; rechaza `draft`/`archived`.
3. **Idempotencia:** busca `(organizationId, idempotencyKey)`. Si existe, devuelve el mismo run (`idempotent: true`). La comprobación y el insert ocurren en una sola mutación; Convex serializa.
4. **Input:** valida contra `inputSchema` (tipos, longitudes, allowlist de modelos/aspect ratios). Rechaza campos desconocidos.
5. **Presupuesto:** crea o reutiliza la misión activa del run con `authorizedBudgetTokens` y `authorizedBudgetUsd` derivados de `settings`/`budgetPolicy` (nunca del input del modelo). La misión no puede ser ampliada por el agente.
6. **Inserta** `workflowRuns` (status `queued`), el primer `workflowSteps` (`queued`) y la actividad `workflow_step` con `{runId, nodeId, attempt:1}` en el `lane` del workflow.
7. **Evento** `workflow.run.started` con `runId` + `correlationId`.

**Nota de rol (decisión D3):** `createAgentMissionServer` exige `admin`. Para que un `operator` pueda iniciar un run, M0 añade `createWorkflowMissionServer` (mismo contrato, sin el `parent_not_in_session` de delegaciones, rol mínimo `operator`) o relaja el mínimo sólo para runs. No se toca el camino de delegaciones.

### 6.2 Ejecución de un paso

```text
worker (lane)  ── claim ──►  harnessActivities[workflow_step]
      │
      ├─ POST /api/orchestration/workflows/step   (x-workflow-secret)
      │     ├─ claimWorkflowStepServer(runId,nodeId,attempt)   ← atómico; si ya no está 'queued' → idempotente
      │     ├─ ejecuta el nodo (puro | capability | agent | media)
      │     ├─ completeWorkflowStepServer(...)                 ← resultado + costo + advance + encola siguientes
      │     └─ completeHarnessActivity(activityId, status)     ← cierre del sobre (idempotente)
      │
      └─ completa la actividad con el resumen (si la ruta ya la cerró, el worker recibe `idempotent:true`)
```

- El **claim del paso** es la defensa real contra doble ejecución: aunque la actividad se redelivery, el segundo intento no vuelve a llamar a Venice ni al MCP.
- El paso tiene su propio `leaseExpiresAt` (`max(node.timeoutMs, 5 min)`), independiente del lease de la actividad.
- La ruta Next declara `maxDuration = 300` y cada nodo tiene `timeoutMs` (default 90 s; media imagen 120 s). Lo que exceda se modela como nodo asíncrono.

### 6.3 Avance del grafo

`advance(run, definition, completedStep)` es una **función pura** en `src/modules/workflows/engine.ts`:

1. Toma las aristas salientes del nodo según `on` (`success`/`error`/`true`/`false`).
2. Para cada destino, comprueba que **todas** sus aristas de entrada estén satisfechas (AND-join simple). Si no, no se encola.
3. Si el nodo destino ya tiene un step `(runId, nodeId)` no terminal, no se duplica.
4. Devuelve `{ enqueue: nodeId[], finishRun?: 'completed'|'failed' }`.

`completeWorkflowStepServer` aplica el resultado en una sola mutación: escribe el step, inserta los siguientes steps + actividades, y si no hay más trabajo cierra el run y liquida la misión. Dos ramas paralelas que terminan a la vez se serializan; la comprobación de existencia del step evita duplicados.

### 6.4 Nodos

| Tipo | Semántica | Determinista |
|---|---|---|
| `transform` | Operaciones declarativas sobre `$input`/`$steps.<id>.output`: `pick`, `default`, `concat`, `template`, `map`, `assert`. Sin `eval`. | Sí |
| `condition` | `when: Expr` con operadores `eq/ne/gt/gte/lt/lte/in/contains/truthy/length`; aristas `true`/`false`. | Sí |
| `approval` | Pausa el run en `waiting_approval`; expira (`expiresAt`) y cancela el run sin llamada externa. | Sí |
| `wait` | `ctx.scheduler.runAfter(ms, enqueueStep)`. Base para polling asíncrono. | Sí |
| `capability` | `extensionKey` + `toolId` + `args`. Reutiliza `decideExtensionInvocation`. `write` ⇒ exige `approval` previo y ejecuta después. | Externo |
| `media.image` | Adaptador Venice: estima costo, reserva USD, genera N variantes, guarda bytes en `assets`. | Externo |
| `agent` (F1) | `runAgentTurn` con cápsula y `outputSchema`; chat de run aislado; presupuesto del paso. | Contenido libre, estructura validada |
| `end` | Mapea `$steps` al `output` del run. | Sí |

### 6.5 Condiciones y expresiones

- Las expresiones son **datos**, no código: `{"path":"$steps.generate.output.assets"}`.
- Sólo se permite resolver rutas sobre un contexto inmutable (`$input`, `$steps`, `$run`, `$org`) con prohibición de prototipos (`__proto__`, `constructor`).
- Toda expresión se evalúa con un límite de profundidad y longitud; los strings se interpolan con `{{...}}` y se escapan.
- **No hay `eval`, `Function`, acceso a `process.env`, ni fetch desde una expresión.** Un test negativo lo verifica.

### 6.6 Reintentos seguros

```ts
type RetryPolicy = {
  maxAttempts: number;          // 1..3 (default 1 = sin reintento)
  backoffMs: number;            // base, exponencial acotado
  retryOn: string[];            // rate_limited | provider_5xx | timeout | transient_network
};
```

- Clasificación del error por **código**, no por texto: `rate_limited` (429), `provider_5xx`, `timeout`, `invalid_request` (400), `payment_required` (402), `content_policy`, `pricing_missing`.
- Sólo se reintenta si el paso es **seguro por construcción**:
  - nodos puros: siempre seguros;
  - `capability` read-only (el permiso viene de `extensions.tools[].permission`): seguro;
  - `capability` write / `media` / `agent`: sólo si el proveedor devolvió un error **antes** de confirmar el efecto, o si el efecto es idempotente por clave (`assets.sha256`, `dataRecords.dedupKey`, `providerJobId`).
- **Ambigüedad:** timeout después de enviar una petición a Venice ⇒ el paso pasa a `blocked` con `AMBIGUOUS_PROVIDER_EFFECT`; el run se pausa. El operador reconcilia (marcar completado con el asset encontrado, o reintentar). Nunca se reintenta en silencio.
- Backoff con `ctx.scheduler.runAfter`; el nuevo intento es un step nuevo (`attempt+1`) y una actividad nueva.

### 6.7 Pausa, cancelación y recuperación

| Acción | Efecto |
|---|---|
| **Pausar** | Run `paused`; no se encolan pasos nuevos. Un paso en vuelo termina y se registra; su salida no avanza el grafo hasta reanudar. |
| **Reanudar** | `active` si la misión tiene saldo; se encolan los pasos pendientes (no los completados). |
| **Cancelar** | `cancelRequestedAt` + run `cancelled`; pasos `queued` → `cancelled` y sus actividades se cierran con `cancelled`; un paso `running` no se puede abortar (sin `signal`): se registra honestamente el costo y no se encola nada más. |
| **Crash del worker** | La actividad vence el lease → `blocked` (no es read-only). `reconcileWorkflowRun` compara actividad vs. paso: si el paso terminó, cierra la actividad; si el paso está `running` sin lease, lo marca `blocked`; si está `queued` y la actividad no existe, lo reencola. Se ejecuta **al leer el run** (panel/API), **al encolar el siguiente paso** y, opcionalmente, por cron en F2: no requiere tocar el bucle del worker. |
| **Reconciliación manual** | `POST /api/orchestration/workflows/runs/:id/control` con `{action:'reconcile'}` (operator): resuelve `blocked` con decisión explícita. |

### 6.8 Aprobaciones

- Se activan por: nodo `approval` explícito, `settings.requireApprovalAboveUsd`, o un `capability` con `requiresHumanApproval`/`permission==='write'`.
- Al pedirla: step `waiting_approval`, run `waiting_approval`, evento `workflow.step.approval_requested`, `expiresAt` (default 24 h).
- Decisión: `POST /api/orchestration/workflows/runs/:id/approve` con `{stepId, decision, reason}`; rol `operator+`; se registra `decidedBy` (address), `decidedByRole`, `decidedAt` y una fila en `auditLogs`.
- Aprobado ⇒ step `queued` + actividad. Rechazado ⇒ run `cancelled`, costo 0, sin lado externo.
- Un aprobador no puede ser el propio agente; el modelo no tiene tool de aprobación. (v0 permite que el mismo operador que inició apruebe; separación de funciones es decisión D4.)

---

## 7. Seguridad, RBAC y aislamiento

### 7.1 Matriz de permisos

| Acción | viewer | operator | admin | owner |
|---|---|---|---|---|
| Ver runs/pasos/assets de su org | ✅ | ✅ | ✅ | ✅ |
| Iniciar run / cancelar / pausar | ❌ | ✅ | ✅ | ✅ |
| Aprobar / rechazar paso | ❌ | ✅ | ✅ | ✅ |
| Crear/editar definición (draft) | ❌ | ❌ | ✅ | ✅ |
| Activar versión / archivar | ❌ | ❌ | ✅ | ✅ |
| Ampliar presupuesto del run | ❌ | ❌ | ✅ | ✅ |

Se aplica en **Convex** (`requireOrgRole`) y se repite en la ruta Next (defensa en profundidad). El navegador nunca aporta `organizationId`, `role` ni `tenantId`.

### 7.2 Aislamiento

- Toda fila lleva `organizationId`; toda mutación lo valida contra la sesión y contra la fila padre (`run.organizationId`, `workflow.organizationId`).
- La cola es single-tenant: el paso re-valida que `activity.organizationId === run.organizationId` antes de ejecutar.
- `assets` se sirve por una ruta autenticada que valida org y devuelve una URL firmada de `_storage`; nunca se acepta un `storageId` del cliente.
- Los inputs/outputs de pasos se guardan **redactados**: sin secretos, sin headers, sin tokens; los prompts se truncan y los binarios nunca entran en `values` ni en mensajes.

### 7.3 Secretos

- M0: Venice usa la clave de plataforma por entorno (`VENICE_INFERENCE_KEY`), resuelta sólo en servidor. No hay BYOK.
- El worker nunca recibe la clave: la llamada a Venice ocurre en la ruta Next del paso.
- `extensions.credentialRef` sigue siendo un nombre de variable; **no** se persiste el valor.
- BYOK por organización es la dependencia **Secrets** (§11.2), no un requisito de M0.

### 7.4 Superficie de ataque

| Vector | Mitigación |
|---|---|
| Navegador dispara ejecución de worker | La ruta de paso exige `x-workflow-secret`; el navegador sólo usa rutas con cookie de sesión. |
| Prompt injection desde resultados MCP/media | El output es dato, nunca instrucción; el nodo `agent` recibe un sobre delimitado y no puede cambiar el grafo. |
| SSRF en `capability` | `mcpSecurity` existente (HTTPS, DNS pinneado, bloqueo de IP privadas, sin redirects). |
| Expresiones maliciosas | Sin `eval`; allowlist de operadores; límites de profundidad/longitud. |
| Doble gasto por reintento | Claim por paso + reserva USD atómica + `providerJobId`/`sha256`. |
| Fuga entre organizaciones por id | Toda lectura resuelve por `(organizationId, id)`, no por id solo. |

---

## 8. Costos y presupuesto

### 8.1 Unidades

- **Tokens** para nodos `agent` (y cualquier llamada LLM): se reutiliza `TurnBudget` + `inferenceUsage`.
- **USD** para media y para nodos externos: nueva dimensión en la misión (`authorizedBudgetUsd`, `reservedUsd`, `consumedUsd`).

El run declara ambos topes; el paso declara su propio tope. La regla es: `consumido + reservado ≤ autorizado` **por moneda**, verificado en una sola mutación (sin `Math.max(0, …)` que oculte el overspend).

### 8.2 Ciclo de costo de un paso

```text
1. estimate(step)                 ← puro: variantes × precio unitario; tokens estimados
2. reserve(step)                  ← atómico: valida disponible y suma reserved
3. ejecuta
4. settle(step, actual)           ← libera la diferencia, suma consumed, registra ledger
```

- Si `estimate` no se puede calcular (precio desconocido) ⇒ `pricing_missing` y el paso **no se ejecuta**. No se inventan precios.
- Si el proveedor no reporta costo real ⇒ se registra la estimación con `costEstimated: true`, explícito en UI y en el ledger.
- Fallo/cancelación ⇒ se libera la reserva completa y se registra el costo incurrido si existe.

### 8.3 Precio de Venice

- `src/modules/workflows/pricing.ts` expone `resolveUnitPrice(provider, model, unit)`, alimentado por configuración de despliegue (`VENICE_PRICE_IMAGE_USD_PER_UNIT`, por modelo si hace falta). **Sin números inventados en el código.**
- El precio es por unidad (imagen), no por token. Se versiona con el deploy; cambiarlo no reescribe runs históricos (cada step guarda su `costUsd` y `costEstimated`).
- Estimación de tokens para nodos `agent`: prompt + histórico (estimador existente en `src/modules/memory/budget.ts`) + margen de salida configurable.

### 8.4 Límites duros

- `workflows.budgetPolicy.maxCostUsd` y `maxTokens` (por run); `settings.maxSteps` (anti-bucle).
- `maxCostUsdPerStep` opcional; excederlo ⇒ `waiting_approval` en vez de fallar (si el workflow lo permite).
- Misión `exhausted` ⇒ ningún paso nuevo; el run termina `failed` con `errorCode: budget_exhausted` y salida parcial.
- La misión no se puede ampliar desde un run; sólo un `admin` por la API existente de misiones.

---

## 9. Trazabilidad y UI

### 9.1 Trazabilidad

| Pregunta | Dónde se responde |
|---|---|
| ¿Qué pasó en este run, en orden? | `workflowSteps` por `by_run_createdAt` + eventos `workflow.*` |
| ¿Quién aprobó? | `workflowSteps.approval` + `auditLogs` |
| ¿Cuánto costó y con qué precio? | `workflowSteps.costUsd/costEstimated` + `agentMissionUsage` + `inferenceUsage` |
| ¿Qué produjo? | `workflowSteps.assetIds` → `assets` (sha256, mime, bytes, provider, prompt) |
| ¿Qué actividad del worker lo ejecutó? | `workflowSteps.activityId` → `harnessActivities` (workerId, attempt, lease) |
| ¿Qué vio el agente? | (F1) mensajes/checkpoints del chat del run |

### 9.2 Eventos nuevos (`orchestratorEvents`)

```text
workflow.run.started | completed | failed | cancelled | paused | resumed | reconciled
workflow.step.started | completed | failed | blocked | approval_requested | approved | rejected
```

`runId` = `workflowRuns._id`; `idempotencyKey` determinista (`wf:<runId>:<nodeId>:<attempt>:<evento>`); `humanApprovalRequired` en las aprobaciones. Se reutiliza el log existente y su índice por tenant/run.

### 9.3 UI (Office, sin pantallas nuevas)

Un panel `AgentWorkflowsPanel` con el mismo patrón que Misiones/Delegaciones (polling 4–15 s, estados honestos):

- **Lista:** definiciones activas + runs recientes (estado, costo, duración, pasos).
- **Detalle de run:** timeline de pasos con estado, intento, costo, error y vínculo a asset/actividad; botones Pausar/Reanudar/Cancelar/Reconciliar; aprobar/rechazar cuando corresponda.
- **Iniciar:** formulario generado desde `inputSchema`; muestra estimación de costo y umbral de aprobación antes de confirmar.
- **Definición (admin):** editor JSON validado + activar/archivar. Sin canvas en M0.

---

## 10. Caso de uso 1: producción multimedia con Venice AI

### 10.1 Workflow M0: `media.image-pack@1`

```text
[input: brief, variants 1..4, aspect]
        │
   validate_input (transform)      ← longitudes, allowlist de aspect/model, límites
        │
   estimate (transform)            ← variants × precio unitario + margen
        │
   needs_approval? (condition)     ← estimate > settings.requireApprovalAboveUsd
      ├── true  → approval         ← humano con rol operator+; expira en 24 h
      └── false → generate
        │
   generate (media.image)          ← N variantes (concurrencia 2), timeout 120 s
        │                              reserva USD → llama Venice → sube bytes a _storage
        │                              → crea assets (sha256, mime, bytes) → settle
        │
   persist (transform)             ← registra referencias en la colección `media_assets` (Data)
        │
   end                             ← output: { runId, assetIds, count, costUsd, provider }
```

### 10.2 Contrato del proveedor (a confirmar)

| Aspecto | Posición de la propuesta |
|---|---|
| Endpoint | `POST {VENICE_API_BASE}/image/generate` (configurable por entorno), autenticado con `Authorization: Bearer`. |
| Modo | **Síncrono** para imagen (respuesta con bytes/base64). Video/audio: asíncrono (submit + poll) en F1/F2. |
| Entrada | `{ model, prompt, negative_prompt?, width, height, variants, seed?, style_preset?, safe_mode? }` — **nombres exactos a verificar** contra la documentación antes de implementar. |
| Salida | Bytes → `_storage`; metadatos normalizados (`mimeType`, `width`, `height`, `bytes`, `sha256`); `providerJobId` si existe. |
| Costo | Unidad × precio configurado; si el proveedor reporta costo, se usa el real. |
| Errores | 400 `invalid_request`, 401 `auth_failed`, 402 `payment_required`, 429 `rate_limited`, 5xx `provider_5xx`, timeout → `ambiguous_provider_effect`. |
| Idempotencia | Venice **no** ofrece clave de idempotencia. Se protege con claim del paso + `sha256` + reconciliación explícita. |
| Límites | `variants ≤ 4` por paso; `bytes ≤ 20 MB` por asset; `prompt ≤ 2 000` caracteres; MIME allowlist. |

### 10.3 Assets y publicación

- Cada imagen se sube a `_storage` con `generateUploadUrl()` (patrón `artifacts.ts`), se calcula `sha256` y se crea `assets`.
- `sha256` repetido en la misma organización ⇒ se reutiliza el asset (no se duplica el binario) y se registra `deduplicated: true`.
- Opcional en M0: `persist` escribe un `dataRecords` en la colección `media_assets` con `{runId, stepId, assetId, prompt, provider, model, costUsd}` y `dedupKey = runId:nodeId:index`.
- La UI muestra la imagen con `<img src="/api/assets/<id>">` (ruta autenticada → URL firmada).
- **No** se envían bytes a ningún modelo, ni se guardan en `values`, ni en logs.

### 10.4 Qué demuestra el corte

- Durabilidad: matar el worker entre pasos no pierde el run.
- Condición: sin aprobación cuando el costo es bajo; con aprobación cuando supera el umbral.
- Costo: reserva y settlement en USD; el run no puede exceder el tope.
- Trazabilidad: cada imagen sabe qué run, paso, prompt, modelo, precio y worker la produjo.
- Honestidad: si Venice falla o no hay precio, no se inventa un resultado.

---

## 11. Dependencias de plataforma

Estas cinco piezas se nombran como dependencias. Sólo **Assets** y **Budgets (USD)** son requisito de M0; el resto entra en F1/F2.

### 11.1 Assets — **requisito de M0**

| | |
|---|---|
| Necesidad | Guardar bytes con MIME, tamaño, hash, procedencia y servirlos con control de acceso. |
| Existe | `_storage` + `generateUploadUrl` (sólo texto, atado a chat) y `dataRecords` (JSON ≤ 64 KB, sin binarios). |
| Falta | `assets` (tabla), subida binaria validada, ruta autenticada, allowlist MIME, límite de tamaño, GC/retensión. |
| Fase | M0 |
| Bloquea | Sin Assets no hay producto: sólo URLs del proveedor, sin durabilidad ni auditoría. |

### 11.2 Secrets — **F2**

| | |
|---|---|
| Necesidad | BYOK por organización (Venice, MCP `api_key`), rotación y no exposición al worker. |
| Existe | `credentialRef` como nombre de variable de entorno global; `authMode: none\|api_key`; el worker rechaza `api_key`. |
| Falta | `organizationIntegrationSecrets` (cifrado AES-GCM + `keyVersion`), resolución server-only, inyección de header, auditoría de uso. Diseño ya esbozado en `docs/P2_AVRIL_INTEGRATIONS.md` §7.1. |
| Fase | F2 |
| Bloquea | M0 usa clave de plataforma; sin Secrets no hay multi-tenant real para media ni extensions `api_key`. |

### 11.3 Skills — **F2**

| | |
|---|---|
| Necesidad | Reutilizar instrucciones/contratos (prompt + tools + esquema de salida) entre nodos `agent`, chats y workflows. |
| Existe | `extensions.type='skill'` declarado pero sin resolver ni ejecutor; `METACOGNITION_SKILL` como texto embebido. |
| Falta | Resolver `(org, skillKey, version)` → prompt + allowlist de tools + `outputSchema`, con RBAC. Propuesta: usar `extensions` (`type:'skill'`, `config` validado) para no añadir tabla. |
| Fase | F2 |
| Bloquea | M0 no lo necesita: los prompts son plantillas del workflow. |

### 11.4 Triggers — **F1/F2**

| | |
|---|---|
| Necesidad | Iniciar runs por evento o por horario, no sólo a mano. |
| Existe | `ctx.scheduler` (Convex) para delays; `convex/crons.ts` vacío; `dataEvents`/`orchestratorEvents` como fuentes de evento. |
| Falta | Trigger declarativo en la definición (`manual`, `event`, `schedule`), `nextRunAt` derivado, y un cron de código que despierte runs vencidos. Los crons son estáticos por deploy: **un** cron por minuto consulta workflows con `schedule` y encola. Sin tabla nueva. |
| Fase | F1 (evento interno) / F2 (horario) |
| Bloquea | M0 sólo trigger `manual`/`agent` con idempotency key. |

### 11.5 Budgets — **requisito de M0 (USD)**

| | |
|---|---|
| Necesidad | Tope en USD por run/paso, reserva atómica, settlement idempotente y precio por modelo. |
| Existe | Misión en tokens, reserva atómica y settlement idempotente; `costUsd` como telemetría sin tope. |
| Falta | 3 campos USD en `agentMissions`; `reserve/settle` por paso; price book por proveedor/modelo; estados `pricing_missing` y `budget_exhausted`. |
| Fase | M0 |
| Bloquea | Sin USD, el caso multimedia no tiene control de costos real (los tokens no miden una imagen). |

### 11.6 Dependencias transversales ya cubiertas

| Pieza | Estado |
|---|---|
| RBAC por organización | Reutilizado (`requireOrgRole`, memberships). |
| Idempotencia de eventos | Reutilizada (`orchestratorEvents.by_tenant_idempotency`). |
| Misiones/pausa | Reutilizadas (con `createWorkflowMissionServer`). |
| MCP/capacidades | Reutilizado (política + `mcpSecurity` + `mcpClient`). |
| Data | Reutilizado para resultados de negocio, no para estado de ejecución. |

---

## 12. Corte vertical mínimo funcional (M0)

### 12.1 Alcance

- 4 tablas, 1 activity key, 1 adaptador, engine puro, runner, provider Venice imagen, 6 rutas de API + 1 de assets, 1 panel.
- Nodos: `transform`, `condition`, `approval`, `media.image`, `end` (+ `wait` para polling).
- Trigger manual (UI/API) con `idempotencyKey`.
- Presupuesto tokens + USD; aprobación por umbral; reconciliación manual.
- Sin: agente, capability, video/audio, schedule, BYOK, canvas.

### 12.2 Slices de implementación

| Slice | Contenido | Gate |
|---|---|---|
| **M0.1 Contrato y motor puro** | `src/modules/workflows/{definition,expressions,engine,pricing}.ts`; validadores de nodos/aristas; tests de determinismo y de expresiones. | `npm run workflows:check` en verde; mismo input ⇒ mismo plan 100 iteraciones; intento de `eval`/`__proto__` rechazado. |
| **M0.2 Persistencia y arranque** | Schema (4 tablas + campos), `convex/workflows.ts` (`start`, `claimStep`, `completeStep`, `cancel`, `pause`, `resume`, `reconcile`), `convex/workflowBudget.ts`. | Run creado con misión; idempotencia de `start`; dos `claimStep` concurrentes ⇒ uno solo gana; run sin saldo rechazado. |
| **M0.3 Cola y ejecución** | `workflow_step` en el catálogo del worker + adaptador; `POST /api/orchestration/workflows/step` con secreto; ejecución de `transform`/`condition`/`end`. | Run de 3 pasos completado por el worker real; matar el worker a mitad ⇒ paso `blocked` y run reconciliable; reintento no duplica pasos. |
| **M0.4 Venice y Assets** | Adaptador `providers/venice.ts`; `assets` + upload; ruta `/api/assets/:id`; estimación y settlement USD. | Imágenes reales guardadas con sha256; costo registrado; 429 reintentado con backoff; 402 sin reintento; timeout ⇒ `blocked`, nunca duplicado. |
| **M0.5 Aprobaciones y UI** | `waiting_approval`, rutas approve/reject, `auditLogs`, `AgentWorkflowsPanel`, formulario de inicio. | Sin aprobación no hay llamada a Venice; rechazo ⇒ costo 0; viewer no puede aprobar ni iniciar; UI muestra timeline real. |
| **M0.6 Certificación** | Regresiones, typecheck, build, documento de prueba manual. | Todos los AC (§12.3) + suites existentes en verde. |

### 12.3 Criterios de aceptación

**A. Motor y determinismo**

| ID | Criterio | Verificación |
|---|---|---|
| AC-01 | Un workflow `active` es inmutable; editarlo produce una versión nueva y los runs viejos siguen apuntando a la vieja. | Test de mutación + lectura del run. |
| AC-02 | El mismo input y los mismos resultados producen el mismo plan de pasos (100 ejecuciones). | `workflows:check` (pureza de `advance`). |
| AC-03 | Las expresiones no permiten `eval`, `Function`, acceso a `process.env`, `__proto__` ni `constructor`. | Test negativo por cada vector. |
| AC-04 | Un workflow supera `maxSteps` ⇒ falla con `step_limit_exceeded`, sin bucle. | Test de grafo cíclico. |

**B. Durabilidad y reintentos**

| ID | Criterio | Verificación |
|---|---|---|
| AC-05 | Un run de N pasos se completa con el worker real y deja N filas `workflowSteps` + N actividades cerradas. | E2E local. |
| AC-06 | Matar el worker entre pasos no pierde el run: al reiniciar, continúa desde el paso pendiente sin repetir los completados. | E2E con kill. |
| AC-07 | Dos claims concurrentes del mismo paso ⇒ una sola ejecución (una llamada al proveedor). | Test de concurrencia con contador de llamadas. |
| AC-08 | Redelivery de la misma actividad no duplica el paso ni el asset. | Test de doble POST al step route. |
| AC-09 | Timeout ambiguo del proveedor ⇒ paso `blocked` + run `paused`; **cero** reintentos automáticos. | Mock que responde lento tras aceptar. |
| AC-10 | 429 se reintenta con backoff hasta `maxAttempts`; 402/400 no se reintentan. | Mock por código de error. |

**C. Aprobaciones y RBAC**

| ID | Criterio | Verificación |
|---|---|---|
| AC-11 | Con estimación > umbral, el run queda `waiting_approval` y **no** se llama al proveedor. | Mock con contador en 0. |
| AC-12 | Aprobar ⇒ ejecuta; rechazar ⇒ run `cancelled`, costo 0, sin asset. | E2E. |
| AC-13 | `viewer` no puede iniciar, aprobar, cancelar ni reconciliar (403 en Next y error en Convex). | Tests por rol. |
| AC-14 | La aprobación registra `decidedBy`, `decidedByRole`, `decidedAt` y fila en `auditLogs`. | Lectura de filas. |

**D. Costos**

| ID | Criterio | Verificación |
|---|---|---|
| AC-15 | El run no puede exceder `maxCostUsd`: la reserva es atómica y el paso que excede se rechaza con `budget_exceeded`. | Dos pasos concurrentes que juntos exceden. |
| AC-16 | Sin precio configurado, el paso falla con `pricing_missing` y no se ejecuta. | Env sin precio. |
| AC-17 | El settlement libera la diferencia y es idempotente: repetirlo no altera `consumedUsd`. | Doble settlement. |
| AC-18 | `agentMissionUsage` y `workflowSteps.costUsd` coinciden para el mismo paso. | Consulta cruzada. |

**E. Multimedia y Assets**

| ID | Criterio | Verificación |
|---|---|---|
| AC-19 | Se generan N imágenes, cada una con `sha256`, `mimeType`, `bytes` y `assetId` recuperable. | Run real acotado (≤ 2 imágenes) en dev. |
| AC-20 | El mismo `sha256` en la misma org reutiliza el asset (no duplica bytes). | Reejecución del paso. |
| AC-21 | Un `viewer` de otra organización no puede leer el asset (403); el dueño sí. | Test cross-org. |
| AC-22 | Si Venice falla, el run termina `failed` con código explícito; no hay imagen ni asset fabricado. | Mock 500 + lectura. |
| AC-23 | Ningún byte, base64 ni secreto aparece en `workflowSteps.output`, `orchestratorEvents`, mensajes o logs. | Grep de base64/“Bearer” en filas y logs. |

**F. Trazabilidad y UI**

| ID | Criterio | Verificación |
|---|---|---|
| AC-24 | El panel muestra el run con estado, pasos, costo, duración y vínculo a asset/actividad, actualizándose solo (polling del panel), sin refresco manual. | Smoke de UI. |
| AC-25 | Cada transición **del motor** emite un evento con `idempotencyKey` determinista y el redelivery no lo duplica (los eventos de actividad conservan su comportamiento actual). | Conteo por run. |
| AC-26 | Pausar/cancelar se reflejan en UI y backend de forma coherente; cancelar no deja pasos `queued` huérfanos. | E2E. |

**G. No regresión**

| ID | Criterio |
|---|---|
| AC-27 | `npm run agents:check`, `tools:check`, `extensions:check`, `harness:delegation:check`, `worker:reactive:check`, `harness:budget:check`, `chat:isolation:check`, `data:check` en verde. |
| AC-28 | `npm run typecheck` y `npm run build` OK. |
| AC-29 | Sin cambios de comportamiento en delegaciones, chat, misiones existentes ni en el worker fuera de la nueva entrada de registro. |
| AC-30 | `git diff` sólo toca los archivos listados en §16.2, todos aditivos. |

### 12.4 Demo de 5 pasos (para Gerry)

1. Abrir Office → Workflows → `media.image-pack` → iniciar con un brief de 2 imágenes y umbral bajo.
2. Ver el run en `waiting_approval` con la estimación de costo y aprobar.
3. Ver el timeline: 2 pasos de generación, costo por paso, assets.
4. Descargar las imágenes desde el detalle del run.
5. Repetir el inicio con el mismo `idempotencyKey` y comprobar que devuelve el mismo run sin volver a gastar.

---

## 13. Fases posteriores

| Fase | Contenido | Depende de |
|---|---|---|
| **M1 — Agéntico** | Nodo `agent` con chat de run (`chats.runOfWorkflowId`), `outputSchema`, tools del especialista, presupuesto por paso. `capability` con MCP read-only y write con aprobación. | SDD S2/S3 cerrados; S1 (hecho). |
| **F2 — Plataforma** | Secrets por organización (BYOK), Skills (`extensions.type='skill'`), triggers por evento y horario, video/audio asíncronos, worker dedicado al lane de workflows. | M1 + decisiones D2/D4. |
| **F3 — Producto** | Editor visual (canvas), fan-out/join avanzado, sub-workflows, plantillas por industria, métricas de éxito, costos por organización en UI. | F2. |

---

## 14. Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| El worker es secuencial por lane | Un paso de 60 s bloquea el carril | Pasos cortos; `variants` con concurrencia interna; worker dedicado en F2. |
| Reutilizar un lane de arnés ensucia su atribución | Confusión operativa | `harnessType='workflow'` (atribución) + `executionHarnessType` = lane; el panel filtra por actividad `workflow_step`. |
| Reintentos de media cuestan dinero | Costo inesperado | Claim por paso, reserva previa, `blocked` en ambigüedad, `maxAttempts ≤ 3`. |
| Bloqueo por crash deja runs colgados | Runs sin cerrar | `reconcileWorkflowRun` idempotente al leer el run y al encolar el siguiente paso + acción manual; cron en F2. |
| Conflictos con el SDD | Retrabajo | Reglas §2.2; rama propia; cambios aditivos; merge después de S2. |
| Eventos y pasos crecen sin GC | Costo de Convex | Archivar runs + retención configurable en F2; el volumen de M0 es bajo y no se borra nada sin decisión explícita. |
| Precios de Venice cambian | Estimaciones obsoletas | Precio por config versionada; `costEstimated` visible; reconciliación desde facturación en F2. |
| El agente “decide” algo que no debe | Pérdida de control | Nodo `agent` sólo produce salida validada; no enruta, no aprueba, no amplía presupuesto. |
| Aprobación sin separación de funciones | Abuso | Decisión D4; v0 registra identidad y permite exigir `approver != starter` por `settings.separationOfDuties`. |

---

## 15. Decisiones abiertas (para revisión)

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| D1 | Nomenclatura | P2 (como se pidió) vs. P4 | **P4** para no colisionar con `P2_AVRIL_INTEGRATIONS.md`; el archivo queda como se pidió. |
| D2 | Lane de ejecución | (a) reutilizar un arnés declarado por workflow; (b) añadir `workflow` a `HARNESS_TYPES`; (c) nuevo set `EXECUTION_LANES` en el claim | **(a) en M0**, (c) en F2 cuando el volumen lo justifique. (b) es invasivo y rompe contratos. |
| D3 | Quién inicia un run | (a) sólo admin; (b) operator+ con misión creada por un wrapper; (c) `operator` y ampliación sólo admin | **(b)**: `createWorkflowMissionServer` con rol `operator`, ampliación admin. |
| D4 | Quién aprueba | (a) operator+ cualquiera; (b) operator+ distinto del que inició | **(a) en M0** con registro; `separationOfDuties` configurable en F2. |
| D5 | Clave Venice | (a) plataforma (env) en M0; (b) BYOK desde el inicio | **(a)**; BYOK es la dependencia Secrets (F2). |
| D6 | Persistencia de resultados | (a) sólo `assets`; (b) `assets` + colección `media_assets` en Data | **(b)**: Data es la superficie de negocio; el asset es la prueba técnica. |
| D7 | Momento de aterrizaje | (a) ahora en rama aparte; (b) después de S2/S3 | **(b)**, con M0.1 (motor puro) empezable ya por ser código nuevo sin dependencias. |
| D8 | Presupuesto por defecto | tokens: 0 (sin LLM en M0); USD: `maxCostUsd` obligatorio en `media.image-pack` | **Obligatorio** para workflows con media; sin tope no se activa la versión. |

---

## 16. Anexos

### 16.1 Contratos TypeScript (borrador, no implementado)

```ts
// src/modules/workflows/definition.ts
export type NodeId = string;

export type Expr =
  | string
  | { literal: unknown }
  | { path: string }                     // $input.x | $steps.<id>.output.y | $run.z
  | { concat: Expr[] }
  | { op: 'eq'|'ne'|'gt'|'gte'|'lt'|'lte'|'in'|'contains'|'truthy'|'length'; args: Expr[] };

export type RetryPolicy = { maxAttempts: number; backoffMs: number; retryOn: string[] };

export type WorkflowNode = {
  id: NodeId;
  type: 'transform'|'condition'|'agent'|'capability'|'media.image'|'approval'|'wait'|'end';
  config: Record<string, unknown>;      // validado por tipo
  retry?: RetryPolicy;
  timeoutMs?: number;
  budget?: { maxTokens?: number; maxCostUsd?: number };
  onError?: 'fail_run' | 'continue';
};

export type WorkflowEdge = {
  from: NodeId;
  to: NodeId;
  on: 'success' | 'error' | 'true' | 'false';
};

export type WorkflowDefinition = {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  settings: {
    lane: 'support'|'b2b'|'prospecting'|'marketing';
    maxSteps: number;
    requireApprovalAboveUsd?: number;
    separationOfDuties?: boolean;
  };
};

// src/modules/workflows/engine.ts
export function advance(args: {
  definition: WorkflowDefinition;
  steps: Array<{ nodeId: NodeId; status: string; output?: unknown; errorCode?: string }>;
  last: { nodeId: NodeId; status: 'completed'|'failed' };
}): { enqueue: NodeId[]; finishRun?: 'completed'|'failed' };
```

### 16.2 Archivos nuevos y modificados

**Nuevos**

```text
convex/workflows.ts
convex/workflowBudget.ts
convex/lib/workflows.ts                 (validadores compartidos, puros)
src/modules/workflows/definition.ts
src/modules/workflows/expressions.ts
src/modules/workflows/engine.ts
src/modules/workflows/pricing.ts
src/modules/workflows/runner.ts
src/modules/workflows/executors/{transform,condition,approval,capability,media,agent,end}.ts
src/modules/workflows/providers/venice.ts
src/lib/workflowServer.ts
app/api/orchestration/workflows/route.ts
app/api/orchestration/workflows/runs/route.ts
app/api/orchestration/workflows/step/route.ts
app/api/orchestration/workflows/runs/[id]/route.ts          (detalle)
app/api/orchestration/workflows/runs/[id]/approve/route.ts
app/api/orchestration/workflows/runs/[id]/control/route.ts  (pause/resume/cancel/reconcile)
app/api/assets/[id]/route.ts
src/components/office/AgentWorkflowsPanel.tsx
script/workflows-check.mjs
script/workflows-e2e-check.mjs
script/venice-media-live-check.mjs      (manual, opt-in)
```

**Modificados (aditivo, mínimo)**

```text
convex/schema.ts                        +4 tablas, +índices, +campos opcionales, +literales de evento
convex/agentMissions.ts                 +reserve/settle por paso (o helper compartido)
convex/lib/harnessActivities.ts         +'workflow_step' en SYSTEM_ACTIVITY_KEYS/SYSTEM_ACTIVITY_DEFS (archivo que S2 modifica: aterrizar después)
script/harness-activity-adapters.mjs    +1 entrada (o import de módulo nuevo)
script/harness-worker.mjs               +registro (si no se hace por import)
src/lib/convexServer.ts                 +wrappers de workflow
src/components/office/OfficeWorld2D.tsx +pestaña Workflows
package.json                            +3 scripts de verificación
```

**No se toca:** `agentDelegations`, `serverAgentChats`, `serverOrchestration`, `app/api/chat/respond/route.ts` (salvo acuerdo explícito con el SDD), `script/delegation-runner.mjs`, `convex/data.ts`.

### 16.3 Comandos de verificación propuestos

```bash
npm run workflows:check          # motor puro: determinismo, expresiones, advance, pricing
npm run workflows:e2e:check      # dev Convex + worker + proveedor mock: durabilidad, aprobación, retry
npm run workflows:media:live     # manual, requiere ALLOW_LIVE_VENICE=1 y tope de 2 imágenes

# regresiones obligatorias
npm run agents:check && npm run tools:check && npm run extensions:check
npm run harness:delegation:check && npm run worker:reactive:check && npm run harness:budget:check
npm run chat:isolation:check && npm run data:check
npm run typecheck && npm run build
```

### 16.4 Glosario

| Término | Significado |
|---|---|
| **Workflow** | Definición versionada de un grafo de pasos. |
| **Run** | Una ejecución de una versión concreta, con su input, presupuesto y estado. |
| **Step** | Un nodo ejecutado, con intento, costo y resultado. |
| **Activity** | Fila de `harnessActivities` que da al step claim, lease y recuperación. |
| **Lane** | Carril del worker (`support/b2b/prospecting/marketing`) sobre el que se reclama la actividad. |
| **Asset** | Bytes almacenados con metadatos y procedencia. |
| **Advance** | Función pura que decide qué nodos se encolan a continuación. |

---

**Fin de la propuesta.** No se implementa código, no se ejecutan migraciones y no se modifica ningún archivo fuera de este documento hasta que la propuesta sea revisada y el SDD en curso libere sus archivos calientes.
