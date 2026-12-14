# 03 — Arquitectura objetivo de Avril Harness

**Objetivo:** un arnés empresarial open source, independiente, portable y especializado en procesos longitudinales, que pueda ejecutarse como CLI, daemon, API, reactor de eventos, scheduler o librería embebida, y que reuse la infraestructura actual (Convex, workers, especialistas, Extensions, aprobaciones, presupuestos, artefactos) sin romperla.

---

## 0. Principios de diseño

1. **Kernel + puertos + adaptadores.** El turno se implementa una vez en un paquete puro (sin Next, sin Convex, sin red) y se ejecuta en cualquier host a través de puertos. Los hosts son adaptadores finos.
2. **Convex sigue siendo el sistema de registro.** No se migra la base. Se define una interfaz estrecha (`HarnessStore`) que el adaptador Convex implementa; un adaptador Postgres/SQLite podrá existir después sin tocar el kernel.
3. **Compatibilidad por comportamiento, no por código.** Cada fase se acepta con la suite de verificación existente (`npm run *:check`) y con *golden traces* comparados paso a paso contra el runtime actual.
4. **Nada se pierde en silencio.** Todo recorte de contexto, toda compactación y toda omisión es explícita, con referencia recuperable y registro en la traza.
5. **El presupuesto es una restricción de primera clase**, no una métrica. Se reserva antes de gastar, se liquida después y el estado `uncertain` existe.
6. **La política es código declarativo y evaluable**, no condicionales dispersos: quién puede qué, con qué presupuesto, con qué aprobación, con qué retención.
7. **El Dashboard es un cliente.** Ninguna capacidad del runtime puede depender de la UI ni de Next.
8. **Longitudinal por diseño.** La unidad de trabajo es el *proceso* (semanas/meses), no el turno. El turno es un átomo dentro de un proceso con obligaciones y estado versionado.
9. **Provenance elemental.** Cada afirmación, decisión y artefacto tiene un origen identificable, con hash de contenido y cadena de derivación.
10. **Todo modo de ejecución usa el mismo kernel.** CLI, daemon, API, eventos, cron y librería comparten turno, tools, presupuesto y traza.

---

## 1. Vista de contenedores

```mermaid
graph TB
  subgraph Hosts["Hosts / modalidades"]
    CLI["CLI<br/>avril run · chat · daemon"]
    SRV["API Server<br/>REST + SSE + OpenAI-compat"]
    DAEMON["Daemon<br/>worker + scheduler + reactor"]
    EMB["Librería embebida<br/>createHarness(ports)"]
    DASH["Dashboard (Next.js)<br/>UI de gestión"]
  end

  subgraph Kernel["@avril/harness-core (TS puro)"]
    TURN["Turn Runner<br/>loop · budget · checkpoint"]
    CTX["Context Engine<br/>plan · selección · compactación"]
    TOOLS["Tool Runtime<br/>validación · permisos · idempotencia"]
    POL["Policy Engine<br/>riesgo · aprobación · cuotas"]
    TRACE["Trace & Provenance<br/>spans · hashes · ledger"]
  end

  subgraph Ports["Puertos"]
    P1[(StorePort)]
    P2[(ModelPort)]
    P3[(ToolPort)]
    P4[(EventPort)]
    P5[(TelemetryPort)]
    P6[(ClockPort)]
  end

  subgraph Adapters["Adaptadores"]
    CVX["Convex Store / Events"]
    PROV["Venice · DeepSeek · NIM · OpenAI-compat"]
    EXT["Extensions (MCP/HTTP/stdio)"]
    OTEL["OpenTelemetry / JSONL"]
    PG["Postgres / SQLite (futuro)"]
  end

  CLI --> TURN
  SRV --> TURN
  DAEMON --> TURN
  EMB --> TURN
  DASH -->|HTTP| SRV
  TURN --> CTX
  TURN --> TOOLS
  TURN --> POL
  TURN --> TRACE
  TURN --- P1
  TURN --- P2
  TURN --- P3
  TURN --- P4
  TURN --- P5
  TURN --- P6
  P1 --> CVX
  P1 -.-> PG
  P2 --> PROV
  P3 --> EXT
  P5 --> OTEL
```

### Paquetes propuestos

| Paquete | Contenido | Dependencias permitidas |
|---|---|---|
| `@avril/harness-core` | Tipos, Turn Runner, Context Engine, Tool Runtime, Policy Engine, Trace, presupuesto | **Ninguna** de host (solo utilidades puras; Zod opcional) |
| `@avril/harness-contracts` | Contratos de arnés, catálogo de tools, esquemas de eventos, versión del protocolo | Solo tipos |
| `@avril/harness-adapter-convex` | `StorePort`, `EventPort`, `TelemetryPort` sobre Convex | `convex`, core |
| `@avril/harness-adapter-models` | `ModelPort` OpenAI-compatible, Venice, DeepSeek, NIM, Anthropic futuro | fetch |
| `@avril/harness-adapter-extensions` | `ToolPort` para MCP (HTTP/stdio), API, gateway | core |
| `@avril/harness-cli` | `avril run/chat/daemon/worker/serve` | core + adapters |
| `@avril/harness-server` | HTTP + SSE + OpenAI-compat; auth y tenancy | core + adapters |
| `@avril/harness-context` | Grafos, retrieval, bitemporalidad, provenance (ver §4) | core |
| `@avril/harness-bench` | Runner de benchmarks longitudinales | core + server |

Regla de oro: **`harness-core` no importa `convex`, `next`, `react` ni `node:http`**. Se verifica en CI con una regla de lint de imports.

---

## 2. El kernel: contratos

### 2.1 Comando y eventos

El turno deja de ser un `POST` y pasa a ser una función que consume un comando y emite eventos:

```ts
// @avril/harness-core
export type TurnCommand = {
  /** Scope obligatorio: organización, proceso, sesión, agente. */
  scope: { organizationId: string; processId?: string; sessionId: string; agentKey: string };
  /** Entrada del usuario o evento del sistema. */
  input: { kind: 'message' | 'event' | 'resume'; text?: string; eventRef?: string };
  /** Presupuesto autorizado; sin esto no hay turno. */
  budget: AuthorizedBudget;
  /** Idempotencia extremo a extremo. */
  idempotencyKey: string;
  /** Modo: conversación (sin tools) u operación (con tools y guards). */
  mode: 'conversation' | 'operation';
  /** Continuación de un checkpoint concreto. */
  resumeFrom?: CheckpointId;
  /** Traza distribuida. */
  trace: { traceId: string; parentSpanId?: string };
};

export type TurnEvent =
  | { type: 'turn.started'; turnId: string; plan: ContextPlanDigest }
  | { type: 'context.assembled'; breakdown: ContextBreakdown }
  | { type: 'model.request'; callId: string; step: number }
  | { type: 'model.delta'; callId: string; text: string }
  | { type: 'tool.requested'; call: ToolCallDescriptor }
  | { type: 'tool.completed'; callId: string; ok: boolean; artifactRef?: string }
  | { type: 'checkpoint.written'; checkpointId: string; sequence: number }
  | { type: 'budget.warning' | 'budget.exhausted'; summary: TurnBudgetSummary }
  | { type: 'turn.completed'; result: TurnResult }
  | { type: 'turn.failed'; error: HarnessError };

export interface Harness {
  run(command: TurnCommand, signal: AbortSignal): AsyncIterable<TurnEvent>;
  // Operaciones de proceso (ver §5)
  resume(checkpointId: CheckpointId, command: TurnCommand): AsyncIterable<TurnEvent>;
  cancel(turnId: string): Promise<void>;
}
```

**Por qué eventos y no un `return`:** permiten (a) SSE en la API, (b) streaming en CLI/TUI, (c) auditoría incremental, (d) reanudación determinista y (e) tests sobre la secuencia de eventos (`golden traces`) en vez de sobre el texto final.

### 2.2 Puertos

```ts
export interface ModelPort {
  call(req: ModelRequest, signal: AbortSignal): Promise<ModelResponse>;
  capabilities(provider: string, model: string): ProviderCapabilities; // cacheado
}

export interface StorePort {
  // mínimo que el turno necesita; no es un ORM
  getSession(scope: Scope): Promise<SessionState>;
  listMessages(scope: Scope, window: WindowQuery): Promise<MessageRow[]>;
  getSummary(scope: Scope): Promise<SummaryState | null>;
  appendMessages(rows: NewMessage[]): Promise<void>;
  writeCheckpoint(cp: CheckpointWrite): Promise<CheckpointId>;
  recordToolCall(row: ToolCallRecord): Promise<void>;
  recordUsage(row: UsageRecord): Promise<void>;
  // presupuesto y aprobaciones (delegadas, no reimplementadas)
  reserveBudget(req: BudgetReservation): Promise<ReservationResult>;
  settleBudget(req: BudgetSettlement): Promise<void>;
  createProposal(p: ProposalInput): Promise<ProposalId>;
  claimProposal(id: ProposalId, actor: Actor): Promise<ProposalClaim>;
  appendEvent(e: DomainEvent): Promise<void>;
}

export interface ToolPort {
  describe(tool: string, scope: Scope): Promise<ToolDescriptor>;
  execute(call: ValidatedToolCall, ctx: ExecContext): Promise<ToolOutcome>;
}

export interface PolicyPort {
  authorize(req: PolicyRequest): Promise<PolicyDecision>; // allow | deny | approve | budget
  riskLevel(tool: string, args: unknown): RiskLevel;
}

export interface TelemetryPort {
  span(name: string, attrs: Record<string, unknown>): Span;
  record(metric: string, value: number, attrs?: Record<string, unknown>): void;
}

export interface ClockPort { now(): number; sleep(ms: number): Promise<void>; }
```

Lo importante no es la firma exacta, sino la **dirección de la dependencia**: el kernel define las interfaces; Convex, Venice y MCP las implementan. Hoy ocurre al revés (`convexServer` y `inference` son módulos concretos que el `route.ts` importa directamente).

### 2.3 Context Engine como interfaz de primera clase

```ts
export interface ContextEngine {
  assemble(input: ContextInput): Promise<AssembledContext>;
  afterTurn(input: AfterTurnInput): Promise<void>;
  compact(input: CompactInput): Promise<CompactResult>;
  recall?(query: RecallQuery): Promise<RecallResult>; // opcional, presupuestado
}
```

Con esto se pueden tener **dos motores** desde el día 1: `legacy` (el actual, extraído) y `v2` (DAG + recuperación), y compararlos con el benchmark del documento 06 sin cambiar el kernel. Es exactamente el patrón de openclaw (`ingest/assemble/compact/afterTurn`) y de deepagents (compactación como vista).

---

## 3. Modalidades de ejecución

| Modalidad | Entry point | Proceso | Estado | Notas |
|---|---|---|---|---|
| **CLI local** | `avril chat`, `avril run --process`, `avril tools`, `avril replay` | efímero | local o Convex | Necesita `StorePort` local (SQLite) o remoto. `avril replay <trace>` reconstruye un turno sin gastar modelo. |
| **Daemon persistente** | `avril daemon` | largo | Convex | Worker + reactor + scheduler en un proceso; healthcheck, señales, `SIGHUP` para recargar política. |
| **API** | `avril serve` | largo | Convex | REST + SSE + (opcional) OpenAI-compatible. La app Next deja de contener el motor. |
| **Reactivo por eventos** | `EventPort` (hoy: suscripción Convex) | largo | Convex | `activity.queued`, `delegation.completed`, `approval.decided`, `document.updated`, `process.due`. |
| **Programado** | scheduler interno (`cron` + `at`) | largo | Convex | Sustituye la dependencia circular "worker llama a la app para metacognición". |
| **Librería embebida** | `createHarness({ ports })` | in-process | inyectado | Para Avril Lab, Motty o un tercero que ya tenga su propia UI y su propia DB. |

### Contrato de la API (borrador)

```
POST   /v1/turns                 → 202 { turnId }            (TurnCommand)
GET    /v1/turns/{id}/events     → text/event-stream         (TurnEvent)
POST   /v1/turns/{id}/cancel
GET    /v1/turns/{id}            → estado + resultado
POST   /v1/proposals/{id}/claim  → { proposal, token }       (aprobación de un solo uso)
POST   /v1/proposals/{id}/decide → { status, result }
GET    /v1/processes/{id}        → proceso, obligaciones, decisiones vigentes
POST   /v1/processes/{id}/tick   → dispara evaluación de due/obligaciones
GET    /v1/capabilities          → tools, modelos, extensiones, límites
GET    /health, /ready, /metrics
```

Se adopta el patrón `/v1/runs` de hermes (aceptar → id → SSE → approve/steer/stop) porque ya está probado en producción por un tercero y es interoperable.

### Modo "seat" para Avril Enterprise

Dos opciones, ambas válidas y no excluyentes:

1. **Avril Harness como seat**: el launcher (`LaunchDSH`-style) aprovisiona un contenedor `avril-harness` con `avril daemon` + UI mínima; reemplaza a Hermes/OpenClaw/DSH para clientes que quieren gobernanza Avril.
2. **Avril Harness como cerebro detrás de un seat**: el seat (Hermes/OpenClaw) llama a `POST /v1/turns`; Avril conserva presupuesto, aprobaciones y provenance. Esto permite **no migrar** a los clientes actuales y ya está medio construido en `router/agent-router.mjs`.

### 3.1 Inferencia intercambiable

El `ModelPort` mantiene una **matriz de capacidades por `provider + model + version`**, no un `if` por proveedor:

```ts
type ProviderCapabilities = {
  nativeTools: boolean;
  parallelTools: boolean;
  strictToolSchemas: boolean;
  jsonSchemaResponse: boolean;
  toolResultRole: 'tool' | 'user' | 'none';
  maxContextTokens: number;
  supportsStreaming: boolean;
  supportsPromptCache: boolean;
};
```

Reglas: (1) la capacidad se declara en configuración; (2) el primer error `unsupported` la degrada para ese modelo y se cachea; (3) nunca se detecta con un probe por turno; (4) el fallback textual sigue existiendo para proveedores sin *function calling*. Hoy Avril ya tiene la resolución `auto` (Venice/DeepSeek primero, genérico después) y el fallback; lo que falta es la matriz explícita y cacheada. Esto es lo que permite "modelos de inferencia intercambiables" sin tocar el kernel.

---

## 4. Infraestructura cognitiva

### 4.1 El problema real

El propio equipo lo documentó: el contexto crece de 5k a 15k en un turno normal, el loop reenvía el prompt completo, el resumen omite sin recuperación posible, los resultados grandes se truncan y no se persisten. Con procesos de 90 días, el problema no es "reducir tokens": es **navegar conocimiento creciente sin saturar la ventana y sin perder trazabilidad**.

La arquitectura objetivo separa cinco cosas que hoy están mezcladas:

| Capa | Qué guarda | Forma de acceso | Coste |
|---|---|---|---|
| **Estado operativo** | checkpoint del turno, pendientes, próxima acción | inyección directa acotada (≤800 tok) | fijo |
| **Memoria de trabajo** | resumen + ventana reciente verbatim | inyección directa | presupuestado |
| **Memoria episódica** | mensajes, tool calls, resultados completos | recuperación por id / búsqueda | por uso |
| **Memoria semántica** | hechos, decisiones, entidades, obligaciones (bitemporal) | consulta estructurada + vectorial | por uso |
| **Conocimiento de dominio** | Blueprint, documentos, catálogos, políticas | grafo + navegación | por uso |

### 4.2 Los cuatro grafos

Se adoptan los cuatro grafos que pide el encargo, pero **derivados**, no escritos a mano: todos se materializan desde eventos que Avril ya persiste (`messages`, `agentToolCalls`, `agentDelegations`, `harnessActivities`, `dataRecords`, `extensionArtifacts`, `orchestratorEvents`).

| Grafo | Nodos | Aristas | Fuente en Avril | Uso |
|---|---|---|---|---|
| **RepoGraph** (de conocimiento, no solo de código) | documentos, artefactos, registros de datos, secciones de Blueprint, versiones | `derived_from`, `cites`, `supersedes`, `belongs_to`, `mentions` | `extensionArtifacts`, `dataRecords`, `workspaceBlueprints`, `messages` | Navegar el corpus del proceso sin cargarlo |
| **InteractionGraph** | turnos, tool calls, observaciones, resultados de actividad | `called`, `produced`, `observed`, `failed`, `delegated_to`, `resumed_from` | `agentToolCalls`, `agentCheckpoints`, `agentDelegations`, `orchestratorEvents` | Reconstruir "qué pasó" y evitar re-ejecutar |
| **AgentTopologyGraph** | agentes, arneses, roles, seats externos | `can_delegate_to`, `specializes_in`, `shares_process`, `reports_to`, `external_seat` | `orchestrationAgents`, `harnessContracts`, `agentExtensionAssignments` | Decidir a quién delegar y con qué límites |
| **Enterprise Domain Graph** | organización, proceso, obligaciones, decisiones, cuentas, productos, objetivos | `owns`, `requires`, `satisfies`, `blocks`, `supersedes`, `measures` | `organizations`, `workspaceBlueprints`, `tasks`, `objectives`, **nuevas tablas de proceso** | Razonar sobre el negocio, no sobre el chat |

**Sobre el nombre "RepoGraph":** en RootRouter designa un grafo de **código** (archivos, imports, directorios) y está poco desarrollado (imports por regex, sin AST ni símbolos). En Avril Harness se generaliza a **repositorio de conocimiento del proceso** (documentos, artefactos, datos, Blueprint). Si más adelante se necesita el grafo de código real —por ejemplo para Avril Lab— se implementa con `ts-morph`/tree-sitter como una proyección más, no como otro sistema.

**Decisión clave:** los grafos no son una base de datos nueva. Son **proyecciones** (vistas materializadas) sobre Convex, con un índice de traversal en memoria o en tabla, reconstruible y descartable. Si mañana se quiere Neo4j/Relate, se cambia el motor de proyección sin cambiar los datos fuente.

### 4.3 Recuperación: cuatro niveles y un presupuesto

| Nivel | Qué | Cuándo | Coste | Estado actual |
|---|---|---|---|---|
| **L0** | resumen acumulativo | siempre | ~900 tok | existe |
| **L1** | recall inyectado (top-k MMR) | solo si hay historia omitida | ~1.200 tok | **no existe** |
| **L2** | tool `recall_memory(query)` | el agente decide | 1 paso del loop | **no existe** |
| **L3** | lectura exacta `read_message(id)` / `read_artifact(ref)` | referencia conocida | mínimo | parcial (`read_artifact` ya está en el catálogo) |

El experimento interno I02 ya midió el coste de L2 (~8–10k tokens por paso) frente a L1 (~1.2k): **L1 debe ser automático cuando hay omisión, L2 solo bajo demanda**. Esa conclusión se conserva.

La selección la realiza **RootRouter como infraestructura externa**, consumida a través del puerto `ContextSelectionProvider` (ADR-0001: no se copia ni se absorbe su implementación). Avril hidrata los candidatos por request desde Convex y envía el presupuesto de tokens; RootRouter devuelve los ids seleccionados. Reglas de integración: `annThreshold: 0` (el prefiltro ANN por defecto trunca a 200 y puede romper el recall), `useChambers: false`, `TF-IDF` local o embeddings propios, y **el índice es efímero** (si se apaga el flag, no queda nada).

### 4.4 Memoria temporal y bitemporalidad

Modelo propuesto (nuevas entidades, no reemplazan nada):

```ts
// Un hecho/atributo con dos tiempos.
fact = {
  id, organizationId, processId, entityId, attribute,
  value,
  // tiempo válido (cuándo es cierto en el mundo)
  validFrom, validTo,          // null = vigente
  // tiempo de transacción (cuándo lo supo el sistema)
  recordedAt, supersededAt,
  sourceRef,                   // documento | mensaje | tool call | humano
  authority,                   // contrato | política | usuario | agente | inferencia
  confidence,                  // confirmed | researched | hypothesis | unknown
  supersedes,                  // id del hecho anterior
}
```

Reglas:
- Nada se sobrescribe: un cambio **cierra** el intervalo anterior y **abre** uno nuevo.
- Toda consulta es `as of (validTime, transactionTime)`.
- Una decisión es un hecho con `attribute = "decision"` y `authority = "usuario"` o `"contrato"`.
- El agente nunca lee la tabla cruda: lee **vistas** (la "memoria" que el sistema decide exponer), para poder medir por separado *alucinación* (dice algo que no está) y *resurrección* (usa algo derogado).

Esto es lo que hoy no existe en ningún proyecto de referencia y lo que convierte "proceso de 90 días" en algo medible.

### 4.5 Metacognición longitudinal

Se conserva el ciclo v0.1 (una inferencia, validación estricta, lease, ≤20 lecciones) y se extiende en tres ejes:

1. **Alcance**: lecciones por agente (hoy) → lecciones por proceso y por organización (opt-in, con provenance de quién las generó).
2. **Contenido**: además de "lecciones", el ciclo puede proponer **enmiendas al estado del proceso** (p. ej. "la obligación X está bloqueada por Y") que pasan por aprobación si tocan compromisos.
3. **Disparo**: por cadencia (hoy), por **evento** (fallo repetido, re-ejecución detectada, obligación vencida) y por **cierre de proceso** (retrospectiva).

Métrica de calidad de la propia metacognición: ¿las lecciones reducen la tasa de re-ejecución y de error en el siguiente proceso comparable? Si no, se retiran (el sistema debe poder demostrar que sirve).

### 4.6 Provenance e integridad

Tres niveles, todos baratos:

1. **Elemento**: cada mensaje, tool call, artefacto y hecho lleva `contentHash = sha256(bytes)` y `sourceRef`. Corrige el fallo de RootRouter (id sin hash).
2. **Cadena**: `provenanceEdges` (`derived_from`, `cites`, `supersedes`, `executed_by`) forman un DAG consultable: "¿de qué documento y versión sale esta decisión?".
3. **Sesión/traza**: un **hash chain** por turno (`prevHash` + `eventHash`) hace detectable la manipulación del log de eventos sin necesidad de blockchain. Es verificable por el cliente con un endpoint `GET /v1/turns/{id}/proof`.

Nada de Celo ni telemetría on-chain: los datos de un tenant no salen del tenant. Si algún día se quiere anclaje externo, se ancla **solo el hash raíz** del proceso, y como opción.

### 4.7 Grafos: ¿Neo4j y Relate?

Decisión recomendada: **no desplegar nada ahora**. Criterios para reconsiderar (y comparativa en el anexo A):

- **Volumen**: >5–10 M de aristas y traversal de profundidad ≥4 en el camino caliente.
- **Latencia**: consultas de vecindad que en Convex requieran más de 2–3 round-trips.
- **Consultas**: necesidad de un lenguaje de grafo (Cypher/GQL) para analistas, no solo para el runtime.
- **Equipo**: capacidad de operar un clúster con backups, upgrades y HA.

Mientras no se cumplan, la proyección vive en Convex (tablas `graphNodes`/`graphEdges` con índices por `(org, type, from)`), y el traversal se hace en el `ContextEngine` con presupuesto. Si se cumple, el orden de evaluación es: **Kùzu embebido** (cero operación) → **Postgres + Apache AGE** (si ya hay Postgres) → **Neo4j** (si hace falta Cypher y ecosistema) → Relate solo como capa de modelado sobre Neo4j, nunca como dependencia crítica.

---

## 5. El proceso como entidad de primera clase

Hoy Avril tiene sesiones, misiones, tareas y actividades. Falta el objeto que el cliente compra: **el proceso**.

```ts
process = {
  id, organizationId,
  objective,                    // qué debe lograrse
  owner: { kind: 'human' | 'agent', ref },
  status: 'draft' | 'active' | 'blocked' | 'closing' | 'closed' | 'cancelled',
  startedAt, dueAt, closedAt,
  budget: { authorizedTokens, authorizedUsd, consumed, reserved },
  obligations: Obligation[],    // SLA, hitos, entregables, revisiones
  decisions: DecisionRef[],     // hechos con vigencia
  agents: AgentRef[],           // quién participa
  artifacts: ArtifactRef[],
  kpis: KpiRef[],               // objetivos medibles
}
```

Sobre él se apoyan:

- **`process.tick`**: evaluación periódica de obligaciones vencidas, decisiones obsoletas y trabajo re-ejecutado; emite eventos al reactor.
- **Cierre**: un proceso solo se cierra con criterios verificables (obligaciones satisfechas, evidencias presentes), lo que da la métrica "coste por proceso cerrado".
- **Retrospectiva**: el ciclo de metacognición de cierre produce lecciones y una evaluación de calidad del proceso.

Esto es lo que permite que el mismo kernel sirva a Avril Dashboard (un proceso = un cliente onboardeado), Avril Lab (un proceso = un experimento), Avril Enterprise (un proceso = un empleado con contrato) y Motty (un proceso = una operación).

---

## 6. El Dashboard como interfaz de gestión

Estado actual: 21 páginas, ~12.9k líneas de componentes, 35 archivos que llaman a `/api/*`, y **un solo componente** (`TasksBoard.tsx`) suscrito directamente a Convex. Es decir: la separación ya está hecha al 95%.

Objetivo:

1. **Contrato de API versionado** (`/v1/*`) con esquemas compartidos; el Dashboard deja de conocer nombres de funciones Convex.
2. **Suscripciones**: el Dashboard puede seguir leyendo Convex en tiempo real **para su propia vista** (es su backend), pero ninguna decisión de negocio se toma ahí. La regla es: *la UI puede leer Convex; solo el runtime escribe estado de ejecución.*
3. **Modo "sin Dashboard"**: el runtime funciona con CLI/API y una UI mínima opcional. El Daemon expone `/health`, `/metrics` y un `/v1/*` completo; el Dashboard es un consumidor más.
4. **Multi-producto**: el Dashboard de Avril, el de Lab y el de Enterprise consumen el mismo `/v1/*`; lo que cambia es el conjunto de procesos y la marca, no el motor.

---

## 7. Seguridad, tenancy y operación

| Tema | Hoy | Objetivo |
|---|---|---|
| Identidad | SIWE + sesión firmada + token de automatización | Igual, con actor explícito en cada comando (`Actor`) |
| Autorización | RBAC + `agentAccess` + scopes en consulta | Policy Engine declarativo, evaluado antes de ejecutar |
| Aislamiento | `organizationId` + scope por chat/actividad/artefacto | Igual + tests adversariales por fase |
| Secretos | Env vars / `defaultCredentialRef` / OAuth store | Igual; nunca en artefactos ni en prompts |
| Red | Loopback para servicios internos, Bearer | Igual; mTLS opcional entre daemon y API |
| Aprobaciones | Propuesta + claim atómico | Igual + binding a la acción (hash de args) |
| Sandbox de tools | No hay (adaptadores en proceso) | Aislamiento por proceso para stdio; contenedor opcional para adaptadores |
| Retención | Implícita | Política por tenant (memoria, trazas, artefactos) |
| Auditoría | `auditLogs` + `orchestratorEvents` | Igual + hash chain + export verificable |

---

## 8. Qué cambia y qué no

| Cambia | No cambia |
|---|---|
| El `POST /api/chat/respond` pasa a ser un adaptador de `POST /v1/turns` | El esquema de Convex (solo se **añaden** tablas/campos) |
| El turno se extrae a `@avril/harness-core` | La semántica de tools, permisos y propuestas |
| El worker consume el `EventPort` en vez de importar scripts | La cola `harnessActivities` y su contrato |
| La memoria gana un `ContextEngine` con L1/L2/L3 | El historial intocable, el CAS y el aislamiento |
| Se añaden `processes`, `facts`, `graph*`, `provenance*` | Las 68 tablas actuales y sus índices |
| El Dashboard consume `/v1/*` | Sus páginas y su diseño |
| Se añade CLI/daemon/librería | El despliegue actual (sigue funcionando en paralelo) |

**Estrategia de convivencia:** durante toda la migración, el camino viejo y el nuevo corren en paralelo con un flag por organización. El camino nuevo escribe en las mismas tablas; el viejo sigue leyendo. Cuando el nuevo supera las puertas de aceptación, se invierte el flag y el viejo queda como rollback por una release.

---

## 9. Riesgos de la arquitectura objetivo

| Riesgo | Mitigación |
|---|---|
| Abstraer de más (puertos que nadie implementa) | Solo 6 puertos; el `StorePort` es el mínimo del turno, no un ORM |
| Doble escritura durante la migración | Un solo escritor por entidad (el nuevo runtime); el viejo solo lee |
| Divergencia de comportamiento | Golden traces: mismo comando → misma secuencia de eventos y mismos efectos |
| El kernel se contamina de Convex | Regla de lint: `harness-core` no importa nada de host; CI lo bloquea |
| Complejidad operativa nueva (más procesos) | `avril daemon` unifica worker+reactor+scheduler en un proceso; el despliegue actual sigue siendo válido |
| Grafos que se desactualizan | Proyecciones reconstruibles + `doctor` que verifica consistencia; nunca fuente de verdad |
| El benchmark se convierte en un proyecto | Se construye sobre escenarios sintéticos y el runtime actual, no sobre clientes reales |

---

## Anexo A — Neo4j y Relate: evaluación (detalle en `08-anexo-grafos.md`)

**Hallazgo que corrige una premisa del encargo:** "Relate" no es un ORM sobre Neo4j. Existen tres cosas con ese nombre: (a) `relate.dev`, un dominio parkeado desde 2022; (b) **Relate by Neo4j** (`relatedb.ai`), una **base de datos de grafos embebida en Rust**, Apache-2.0, publicada en noviembre de 2026, single-writer, in-memory, con Cypher 25 y vector index; y (c) `@relate`, la herramienta de escritorio de Neo4j (GPL-3.0). La evaluación relevante es (b).

| Motor | Licencia | Límites que importan | Veredicto |
|---|---|---|---|
| **Neo4j Community** | GPLv3 | **Una sola base estándar**, sin clúster/failover, sin backup online, sin RBAC ni CDC; vector sí (HNSW) | Solo evaluación local. Nunca producción multi-tenant |
| **Neo4j EE / Aura** | Comercial | Aura Pro $65/GB-mes (1 GB mín.), Business Critical $146/GB-mes; HA desde 3 nodos | Opción si se cruza el umbral y se quiere gestionado |
| **Relate** | Apache-2.0 | In-memory, **un solo escritor**, sin clúster, sin multi-tenant, sin bitemporal; 1.6.0 a 6 semanas de vida | Proyección embebida / análisis local. **Nunca fuente de verdad** |
| **Kùzu** | MIT | **Archivado en oct-2025** | Descartado |
| **Memgraph** | BSL 1.1 → Apache-2.0 a 4 años | In-memory (RAM ≈1,5–2× grafo), failover solo Enterprise | Buena opción self-host si cabe en RAM |
| **FalkorDB** | SSPLv1 o AGPLv3 | Subconjunto de openCypher | Riesgo legal para producto distribuido |
| **Postgres + pgvector (+ AGE)** | Apache-2.0 / PostgreSQL | AGE con actividad baja; pgvector 1.0 maduro | **Única opción que impone integridad temporal** con `tstzrange` + `EXCLUDE` |
| **Oxigraph** | Apache-2.0 | RDF/SPARQL, "heavy development", sin vector | Solo si el modelo es RDF/PROV |

**Límites de Convex que fijan el techo real del grafo sobre Convex** (verificados en la documentación oficial):

- **4.096 rangos de índice leídos por `query`/`mutation`** (además de 16 MiB y 32.000 documentos escaneados). Un salto de grafo consume al menos un rango.
- Con fan-out 10, **4 saltos ya superan el límite**; con fan-out 5, aguanta ~5 saltos.
- **La búsqueda vectorial de Convex solo se ejecuta dentro de `actions`**, no en `queries` reactivas: la recuperación vectorial del contexto no puede ser reactiva.

**Conclusión:** la proyección sobre Convex cubre el caso hasta ~1–5 M de aristas con traversal de ≤3 saltos. Desplegar un grafo dedicado **antes** de tener el modelo de proceso, los benchmarks y la instrumentación de bytes leídos sería optimización prematura. La puerta queda abierta con `GraphPort`.

---

## Anexo B — Mapa de reutilización por modo de ejecución

| Modo | Qué se reutiliza de Avril | Qué se reutiliza de los reference | Qué es nuevo |
|---|---|---|---|
| CLI | Kernel, tools, presupuesto, contratos | Contrato de comandos y hooks (hermes) | Empaquetado y `StorePort` local |
| Daemon | Worker, cola, lease, heartbeat | Wake queue/coalescing (paperclip), scheduler (openclaw) | Proceso único con reactor |
| API | Kernel, herramientas, telemetría | `/v1/runs` + SSE (hermes) | Contrato `/v1/*` versionado |
| Eventos | Suscripción Convex, `orchestratorEvents` | Reactor por eventos (paperclip) | Catálogo de eventos de dominio |
| Scheduler | Metacognición, worker | Scheduler con coalescing (openclaw) | Cron/at interno y `process.tick` |
| Librería | Kernel, contexto | `BackendProtocol` (deepagents) | Puertos + `createHarness` |
