# 05 — Plan incremental para independizar el runtime sin romper capacidades

**Estrategia:** *strangler fig* (envolver lo viejo, no reescribirlo), ejecución en paralelo con flag por organización, y aceptación por **golden traces** (mismo comando → misma secuencia de eventos y mismos efectos). Ninguna fase requiere detener el servicio ni migrar datos.

**Regla de oro:** cada fase termina con (a) la suite existente en verde, (b) un criterio de paridad medible, (c) rollback en <5 minutos por flag o por redeploy de la versión anterior.

---

## 0. Supuestos y restricciones

- Equipo: 1–2 personas con conocimiento del código; el resto del equipo sigue en producto.
- No se cambia el esquema de forma destructiva: solo se **añaden** tablas, campos e índices.
- El runtime viejo y el nuevo conviven; el **nuevo es el único escritor** de las entidades que posee (turnos, checkpoints, eventos nuevos). El viejo solo lee.
- Cada fase es desplegable y reversible por separado.
- Estimaciones en días-persona, orden de magnitud: **S** ≤3, **M** 4–10, **L** 11–25, **XL** >25.

---

## 1. Vista general

| Fase | Nombre | Resultado visible | Esfuerzo | Riesgo | Flag |
|---|---|---|---|---|---|
| **P0** | Línea base e instrumentación | Trazas y coste medibles; replay | M (8) | Bajo | — |
| **P1** | Extracción de módulos puros | Paquetes internos sin cambio de comportamiento | M (10) | Bajo | — |
| **P2** | Kernel del turno | `runTurn()` in-process; la ruta es un adaptador | XL (25–30) | **Alto** | `HARNESS_KERNEL` |
| **P3** | CLI local | `avril run/chat/replay` contra el mismo backend | M (10) | Medio | — |
| **P4** | Daemon | Worker + scheduler + reactor sin depender de Next | M (15) | Medio | `HARNESS_DAEMON` |
| **P5** | API `/v1` + SSE | Contrato público; Dashboard migra | L (15) | Medio | `HARNESS_API_V1` |
| **P6** | Contexto v2 | DAG + recuperación L1/L2/L3 + artefactos persistentes | L (20) | **Alto** | `CONTEXT_ENGINE=v2` |
| **P7** | Proceso + bitemporal + grafos | Modelo longitudinal y navegación | XL (30) | Alto | `PROCESS_MODEL` |
| **P8** | Empaquetado y self-host | Imagen, perfiles, seat para Enterprise | M (10) | Medio | — |

**Total:** ~143 días-persona (rango 110–190). Con 1 persona, ~7 meses; con 2, ~4 meses.

---

## 2. Fases en detalle

### P0 — Línea base e instrumentación (sin cambio de comportamiento)

**Objetivo:** poder demostrar que el runtime nuevo hace lo mismo y cuesta lo mismo.

> **Ejecutado el 2026-12-14 en modo offline y reproducible.** Por la restricción de no ejecutar operaciones facturables, P0 se entregó como arnés de replay con 6 escenarios y 9 variantes, reutilizando `TurnBudget`, `readMemoryConfig` e `inferenceCostUsd` reales: [`harness/runtime-p0/`](../../harness/runtime-p0/README.md). La instrumentación en vivo de `POST /api/chat/respond` se hace en P2 con `HARNESS_TRACE=shadow`; el contrato de traza ya está congelado y es el mismo que consumirá ese adaptador.

Entregables:

1. `contextBreakdown` completo por inferencia (system, tools, summary, history, observations, overhead) y `contextHash`.
2. Ledger de uso por turno: `calls`, `steps`, `inputTokens`, `outputTokens`, `cachedTokens`, `costUsd`, `elapsedMs`, `stopReason`, `model`, `promptVersion`. Se escribe en `inferenceUsage` (campos nuevos opcionales) y se agrega por `turnId`.
3. **Golden trace recorder**: envuelve el `POST` actual y guarda la secuencia de eventos (`model.request`, `tool.requested`, `tool.completed`, `checkpoint.written`, `turn.completed`) con hash de payloads, en `.harness-runs/traces/<turnId>.jsonl` (fuera de Convex).
4. **Replay tool**: `node script/trace-replay.mjs <trace>` reconstruye el turno contra un modelo mock y compara la secuencia; no gasta tokens.
5. Dashboard mínimo de paridad: una página interna (o CLI) que muestra "turnos con trace", coste medio, distribución de `stopReason`.

Archivos: `app/api/chat/respond/route.ts` (solo instrumentación), `src/lib/trace.ts` (nuevo), `script/trace-replay.mjs` (nuevo), `convex/inferenceUsage.ts` (campos nuevos), `schema.ts` (aditivo).

**Aceptación:**
- 100 turnos consecutivos en dev con trace completo y replay determinista (mismo hash de secuencia) en ≥95%.
- El coste medido por turno coincide ±2% con la suma de `inferenceUsage`.
- Cero cambios de comportamiento observable (misma respuesta, mismos tool calls).

**Rollback:** quitar el wrapper; los campos nuevos quedan vacíos.

---

### P1 — Extracción de módulos puros (mecánica, sin cambio de comportamiento)

**Objetivo:** mover a paquetes internos lo que ya es puro, para que el kernel pueda depender de ellos.

> **Ejecutado el 2026-12-14.** Contratos v1 en `packages/harness-contracts`, seis módulos puros y siete puertos en `packages/harness-core`, con shims de compatibilidad, 21 pruebas verdes, `typecheck` y `build` en verde. Detalle, bloqueos y criterios en [`P1-EXTRACTION-RESULTS.md`](P1-EXTRACTION-RESULTS.md). La frontera RootRouter quedó versionada en `ContextSelectionProviderV1` y el presupuesto de familia se calcula sin enforcement.

Entregables:

1. `packages/harness-contracts`: `harnessContracts.ts`, `harnessActivities.ts`, tipos de tool, esquemas de eventos, `version` del protocolo.
2. `packages/harness-core/src/pure`: `TurnBudget`, `estimatePromptTokens`, `toolSchema`, `toolSelection`, `turnClosing`, `toolErrors`, `agentPersonas`.
3. Regla de lint: `harness-core` no importa `convex`, `next`, `react`, `node:*`.
4. `tsconfig` paths + build (tsup/tsc) y publicación local con workspaces.

**Aceptación:** `npm run typecheck` y los 54 checks en verde; el worker importa `harness-contracts` en vez de `../convex/lib/*.ts`; bundle del worker reproducible.

**Rollback:** los paquetes son reexports; volver a los imports directos es un revert.

---

### P2 — Kernel del turno (la fase crítica)

**Objetivo:** que el turno sea una función que emite eventos, ejecutable fuera de Next.

Entregables:

1. `@avril/harness-core` con `Harness.run(command, signal)` y `PolicyPort`, `StorePort`, `ModelPort`, `ToolPort`, `TelemetryPort`.
2. `@avril/harness-adapter-convex` con los ~15 métodos del `StorePort` usados por el turno (no los 68 tables).
3. `route.ts` reducido a: auth, parseo, `harness.run(...)`, streaming de la respuesta. **Objetivo: <150 líneas.**
4. `delegation-runner` invoca el kernel **in-process** (o por `POST /v1/turns` en P5), no un route handler.
5. Paridad de propuestas: confirmar/cancelar sigue siendo un comando del kernel, no lógica de ruta.

**Aceptación (puertas duras):**
- Golden trace: 100 turnos reales (dev, anonimizados) con **secuencia de eventos idéntica** al camino viejo, salvo timestamps e ids.
- Efectos idénticos en Convex: mismos `agentToolCalls`, `agentCheckpoints`, `inferenceUsage` (salvo campos nuevos).
- `agents:check`, `harness:*`, `memory:check`, `chat:*`, `tools:check`, `extensions:check` en verde.
- Presupuesto: mismo `stopReason` en los mismos escenarios de agotamiento.
- Latencia p95 no peor que +5%.

**Riesgo principal:** el `route.ts` tiene lógica entrelazada (architect vs agent, propuestas, síntesis, ramas de proveedor). **Mitigación:** extraer por *seams* verificados: primero herramientas y presupuesto, luego contexto, luego el loop, luego propuestas; cada extracción con su test.

**Rollback:** `HARNESS_KERNEL=off` → la ruta ejecuta el camino viejo (que se conserva una release).

---

### P3 — CLI local

**Objetivo:** demostrar que el kernel no necesita Next.

Entregables:

1. `avril chat` (REPL), `avril run --process --agent --message`, `avril replay`, `avril tools list`, `avril doctor`.
2. Config por perfil (`~/.avril/config.toml`): backend (Convex remoto o local), modelo, credenciales por referencia de entorno.
3. `StorePort` local sobre SQLite **solo para `avril replay` y tests** (no para producción multi-tenant).
4. Salida: texto, JSON y eventos (`--json-events`).

**Aceptación:** un turno completo por CLI contra el Convex de dev, con las mismas tools, presupuesto y checkpoint; `avril replay` reproduce el trace de P0 sin red.

---

### P4 — Daemon

**Objetivo:** un proceso que hace lo del worker + scheduler + reactor, sin depender de la app.

Entregables:

1. `avril daemon`: `EventPort` (suscripción Convex), claim/lease, adaptadores, heartbeat, reconciliación.
2. **Scheduler interno**: cron/at para `process.tick` y para el ciclo de metacognición — elimina la dependencia circular `worker → app → /api/orchestration/metacognition/run`.
3. Health/ready/metrics; señales (`SIGTERM` drena, `SIGHUP` recarga política).
4. Migración de los 5 adaptadores a `@avril/harness-adapters-*` (proceso hijo por adaptador lento, opcional).

**Aceptación:** dos workers conviven sin duplicar (claim atómico); `worker-reactive-check` y `worker-status-counter-check` en verde; el daemon procesa la cola con la app **apagada**; la metacognición corre sin la app.

**Rollback:** el script actual sigue existiendo y es el que corre en producción hasta P4.x.

---

### P5 — API `/v1` + SSE

**Objetivo:** contrato público estable; el Dashboard deja de conocer el motor.

Entregables:

1. `avril serve`: `POST /v1/turns`, `GET /v1/turns/{id}/events` (SSE), `cancel`, `GET /v1/turns/{id}`, `POST /v1/proposals/{id}/claim|decide`, `GET /v1/processes/{id}`, `GET /v1/capabilities`, `GET /health|/ready|/metrics`.
2. Auth: token de automatización + sesión; actor explícito; rate limit por tenant.
3. **Compatibilidad**: `POST /api/chat/respond` se mantiene como proxy 1:1 durante 2 releases (mismos códigos de error).
4. Migración del Dashboard por páginas, con A/B por organización.

**Aceptación:** el Dashboard funciona con `/v1/*` sin cambios de comportamiento; contrato congelado y versionado; OpenAPI publicado; SSE con reconexión y `Last-Event-ID`.

**Rollback:** el proxy vuelve a apuntar al camino viejo con un flag.

---

### P6 — Contexto v2 (DAG + recuperación + artefactos)

**Objetivo:** resolver P1–P11 sin degradar coste ni calidad.

Entregables:

1. `ContextEngine` v2: historial inmutable + DAG de summaries con punteros; compactación como vista; escalera de 3 niveles (normal/agresiva/truncación determinista).
2. Offload: tool result > umbral → artefacto (`storageId`, `sha256`, `bytes`, `preview`) + `read_artifact(offset, limit)`. Nuevos campos en `agentToolCalls`.
3. Recuperación L1 (inyección automática si hay omisión, ~1.2k tokens), L2 (`recall_memory`), L3 (`read_message`/`read_artifact`).
4. `select` con MMR y presupuesto (R1).
5. Modos `off` / `shadow` / `on` por organización; en `shadow` se calcula y se registra sin inyectar.

**Aceptación (las puertas del experimento I02 §12.5, que ya están pre-registradas):**
- Tokens de entrada del turno completo: B ≤ A (objetivo −10%), contando el loop.
- Calidad de memoria: B ≥ A en aciertos de aguja, con IC inferior > −5 pp.
- Dato obsoleto: B ≤ A. Inyección: 0 adherencias.
- Latencia: overhead del recall p95 ≤150 ms; e2e p95 ≤ +10%.
- Coste: B ≤ A. Robustez: 0 fallos de turno atribuibles al recall.

**Rollback:** `CONTEXT_ENGINE=legacy` (el motor actual sigue existiendo como implementación).

---

### P7 — Proceso, bitemporalidad y grafos

**Objetivo:** la longitudinalidad, que es el producto.

Entregables:

1. Tablas nuevas: `processes`, `obligations`, `facts` (bitemporal), `decisions`, `provenanceEdges`, `graphNodes`, `graphEdges`.
2. `process.tick` (scheduler) que detecta obligaciones vencidas, decisiones obsoletas y trabajo re-ejecutado.
3. Proyección de los 4 grafos desde eventos existentes, con `doctor` de consistencia.
4. `GraphPort` sobre Convex (traversal acotado, `asOf`), con instrumentación de bytes/rangos leídos.
5. Cierre de proceso con criterios verificables + retrospectiva metacognitiva.
6. Export verificable: `GET /v1/processes/{id}/proof` (hash chain + lista de evidencias).

**Aceptación:** un proceso de prueba de 30 días simulado se cierra con evidencia completa; consulta `as-of` correcta en 100% de los casos de prueba; consistencia de proyección verificada por `doctor`; coste de traversal dentro del límite (documentado y medido).

**Rollback:** `PROCESS_MODEL=off`; las tablas nuevas quedan vacías y el runtime sigue funcionando como en P6.

---

### P8 — Empaquetado y self-host

**Objetivo:** instalación local, self-hosting e infraestructura gestionada.

Entregables:

1. Imagen Docker `avril-harness` (daemon + API + UI mínima opcional), con `AVRIL_HOME`, volúmenes y healthcheck.
2. Perfiles: `local` (SQLite + modelo local/remoto), `server` (Convex + API), `seat` (una instancia por cliente, estilo `LaunchDSH`).
3. Publicación: npm de los paquetes, `docker compose` de referencia, `avril doctor` con diagnóstico.
4. Contrato de seat para Avril Enterprise: `POST /api/companies` compatible con el launcher existente.
5. Documentación: instalación, configuración, backup/restore, upgrade, límites.

**Aceptación:** instalación desde cero en una VM limpia en <15 minutos; `avril doctor` verde; upgrade de versión con migración aditiva verificada; el seat responde `/health` y `/v1/capabilities`.

---

## 3. Compatibilidad: qué se congela y qué puede cambiar

| Superficie | Congelado hasta | Nota |
|---|---|---|
| Tablas de Convex existentes | Siempre | Solo aditivo; nunca drop/rename sin migración de 2 releases |
| `POST /api/chat/respond` (forma y códigos de error) | 2 releases tras P5 | Luego deprecated con aviso |
| `agentToolCalls`, `inferenceUsage`, `agentCheckpoints` | Siempre | Campos nuevos opcionales |
| Semántica de tools (nombres, args, permisos) | Siempre | Cambiar un nombre es breaking; se versiona la tool |
| Semántica de propuestas (`pending/executing/…`) | Siempre | — |
| Formato de `harnessActivities` | Siempre | Campos nuevos opcionales |
| Contrato `/v1/*` | Desde P5, con versión | Breaking → `/v2` |
| Formato de trace | Desde P0 | Versionado en el nombre del archivo |

---

## 4. Riesgos del plan y mitigaciones

| Riesgo | Probabilidad | Impacto | Mitigación | Detección |
|---|---|---|---|---|
| P2 se convierte en reescritura encubierta | Media | Alto | Extracción por *seams* con paridad por trace; si un seam no da paridad, se revierte y se replantea | Días sin cerrar un seam |
| Doble escritura y divergencia | Media | Alto | Un solo escritor por entidad; el viejo solo lee | `doctor` de consistencia diaria |
| Regresión silenciosa de calidad | Alta | Alto | Golden traces + suite existente + canario por organización | Alertas de `stopReason`, tool errors, coste |
| El contexto v2 mejora recall pero empeora coste | Media | Medio | Puertas pre-registradas de I02 §12.5; si no pasa, se queda `legacy` | A/B |
| Proceso/bitemporal se sobredimensiona | Alta | Medio | Empezar con `facts` y `obligations` mínimos; grafos después | Revisión de alcance al final de P7.1 |
| Deuda de UI (Dashboard acoplado a `/api/*`) | Media | Bajo | Proxy 1:1 y migración por páginas | Páginas rotas en canario |
| Presión de producto interrumpe la migración | Alta | Alto | Cada fase es entregable y reversible; no hay "big bang" | — |

---

## 5. Decisiones que requieren aprobación antes de empezar

1. **¿El kernel se publica como paquete npm open source desde P1, o primero interno y se abre en P8?** (recomendado: interno hasta P5, luego open source con licencia Apache-2.0).
2. **¿El nombre y el scope del paquete?** (`@avril/harness-*` vs repo nuevo `avril-harness`).
3. **¿Convivencia de dos escritores durante P2?** (recomendado: no; el kernel es el único escritor desde el primer día del flag).
4. **¿Se migra el Dashboard en P5 o se mantiene el proxy hasta P8?** (recomendado: migrar en P5, dejar proxy 2 releases).
5. **¿El proceso (`processes`) se introduce en P7 o se adelanta a P2 como contexto mínimo?** (recomendado: P7; antes no hay datos que lo justifiquen).
6. **¿RootRouter se absorbe como paquete interno o se mantiene como repo externo?** **Resuelto (ADR-0001):** se mantiene independiente y se consume por puerto; no se absorbe ni se copia.
7. **¿Se publica el benchmark (doc 06) como artefacto open source?** (recomendado: sí, es la mejor prueba de la tesis del producto).
8. **¿Qué se hace con Avril Enterprise seats?** (recomendado: opción "Avril Harness como seat" en P8, sin migrar a los clientes existentes).

---

## 6. Qué se puede vender al final de cada fase

| Fase | Mensaje de producto |
|---|---|
| P0 | "Sabemos exactamente cuánto cuesta y qué pasó en cada turno" |
| P2 | "El motor de Avril ya no depende de Next" |
| P3 | "Se puede ejecutar Avril desde una terminal" |
| P4 | "Avril corre sin el Dashboard" |
| P5 | "Avril es una API con contrato estable" |
| P6 | "Avril no olvida lo que importa y no arrastra lo obsoleto" |
| P7 | "Avril sostiene procesos de 90 días con evidencia verificable" |
| P8 | "Avril se instala en tu infraestructura en 15 minutos" |
