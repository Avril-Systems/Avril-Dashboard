# Avril Harness Runtime 2.0 — SDD operativo

**Estado:** implementación completa y validada offline (V4). Validaciones de infraestructura real pendientes (ver checklist, sección V4).
**Rama:** `feat/avril-harness`. **Base:** `Avril-Dashboard` @ `56687db`.

## 1. Alcance

Avril Harness es un arnés empresarial independiente del Dashboard, con:

- kernel de turno portable (puertos + adaptadores),
- modalidades CLI, daemon, API, eventos, scheduler y librería,
- contexto con recuperación y provenance epistémico,
- gobernanza con presupuesto autorizado y aprobaciones,
- telemetría, provenance y auditoría separados,
- proceso longitudinal como unidad de trabajo.

**No** es: un reemplazo de Convex, un fork de RootRouter, una reimplementación de la UI del Dashboard ni un runtime de ejecución de efectos externos sin aprobación.

## 2. Decisiones vigentes (ADR)

| ADR | Decisión |
|---|---|
| [0001](adr/0001-p0-decisions.md) | RootRouter independiente por puerto; continuidad sobre ahorro de tokens; provenance obligatorio; tres flujos separados; anclaje Celo opcional |
| [0002](adr/0002-provenance-epistemic-model.md) | Cinco clases epistémicas y verificación separada del hash (integridad ≠ veracidad) |

## 3. Fronteras de paquetes

```text
packages/harness-contracts   tipos, constantes y validadores (sin I/O)
packages/harness-core        presupuesto, contexto legacy, puertos (sin host)
packages/harness-runtime     kernel, store local, CLI y API (nuevo en P2+)
src/**                       shims de compatibilidad y adaptadores de la app
```

Regla: `harness-core` no importa `next`, `convex`, `react` ni `node:*`; `harness-runtime` puede usar `node:*` y `fetch`, nunca Next.

## 4. Fases

| Fase | Entregable | Estado |
|---|---|---|
| P0 | Línea base, traza/provenance/auditoría, 6 escenarios | ✅ |
| P1 | Contratos v1, módulos puros, puertos, frontera RootRouter, presupuesto de familia | ✅ |
| P2 | Kernel de turno portable + adaptador de store local + pruebas | ✅ implementado · paridad real pendiente (I2/I3) |
| P3 | CLI (`avril run/chat/replay/doctor`) | ✅ |
| P4 | Daemon (cola, scheduler, reactor) | ✅ |
| P5 | API `/v1` + SSE | ✅ OpenAPI incluido |
| P6 | Contexto v2 (recuperación, artefactos, checkpoints) | ✅ · corrida A/B real pendiente |
| P7 | Proceso, bitemporal y grafos | ✅ |
| P8 | Empaquetado, perfiles y self-host | ✅ implementado · imagen sin validar (I4) |

**Validación de producción (2026-12-21):** `main` integrada y desplegada en Vercel; Convex producción con `harnessTurns`; `HARNESS_KERNEL=1` para chats de agentes; NIM (`thinkingmachines/inkling-2-mini`) configurado. E2E de CLI y Dashboard realizado. Quedan pendientes: paridad A/B con tráfico real, MCP operativo, aprobaciones/cancelación desde CLI, tokens por usuario, retención y arquitectura de lecciones reales. Ver `PRODUCTION-RUNBOOK.md`.

## 5. Protocolo de Ejecución Autónoma (obligatorio)

Estas reglas aplican a **todas** las sesiones que trabajen en este SDD. No
requieren autorización adicional una vez aprobada la fase.

### 5.1 Ejecución entre slices

1. Seleccionar el siguiente pendiente del [CHECKLIST](CHECKLIST.md) (el checklist es la fuente de verdad del estado).
2. Implementar el slice de forma completa y acotada; reutilizar capacidades existentes antes de crear unas nuevas.
3. Validar de forma **proporcional al cambio** según la escala V0–V4.
4. Actualizar el checklist (hecho, evidencia, pendientes nuevos).
5. Commit incremental con mensaje descriptivo.
6. `git push` a `feat/avril-harness`.
7. Continuar inmediatamente con el siguiente slice, sin pedir autorización intermedia.

### 5.2 Validación incremental (V0–V4)

| Nivel | Qué incluye | Cuándo |
|---|---|---|
| **V0** | Revisión del diff limitada a los archivos tocados, `git diff --check`, parse/syntax check | **Siempre** |
| **V1** | `tsc --noEmit` focalizado o global si cambian tipos, contratos o interfaces | Cuando el slice toca tipos/contratos |
| **V2** | Pruebas unitarias directamente relacionadas con el cambio | Cuando hay lógica nueva o modificada |
| **V3** | Integración y regresión de los módulos afectados | En hitos que integran varios slices |
| **V4** | Validación integral (`typecheck`, `harness:test`, `p0:verify`, regresión offline) y `build` | **Solo al cierre del SDD** |

Reglas:

- **Obligatorio** probar seguridad, aislamiento, permisos, presupuestos, aprobaciones, idempotencia y efectos secundarios cuando el slice modifique esas capacidades.
- **Prohibido** ejecutar build, regresiones globales, E2E, Playwright o benchmarks completos después de cada slice.
- No se repiten pruebas exitosas si no hubo cambios que puedan invalidarlas.

### 5.3 Continuidad

- El [CHECKLIST](CHECKLIST.md) es el checkpoint persistente; se actualiza en cada slice.
- No repetir auditorías, planificación ni investigaciones ya documentadas.
- No solicitar autorización entre slices o fases previamente aprobadas.
- No generar reportes extensos intermedios; el reporte consolidado se entrega al cierre o al alcanzar una condición de parada.
- Las validaciones que requieran infraestructura (Convex real, app, imagen, inferencia facturable) se registran como pendientes y se continúa con tareas independientes.

### 5.4 Condiciones de parada

Se detiene la ejecución autónoma solo si:

1. El SDD está completo (todas las fases y validaciones de cierre).
2. Existe un bloqueo crítico de arquitectura, seguridad o integridad de datos.
3. Se alcanza el límite efectivo del harness (contexto/presupuesto).
4. Se necesita autorización humana para infraestructura, producción o gasto facturable.

### 5.5 Restricciones permanentes

- Trabajar exclusivamente en `feat/avril-harness`; no tocar `main`, producción, VPS ni deployments de Convex.
- No crear ramas, worktrees, repositorios ni infraestructura no aprobada.
- No ejecutar llamadas de inferencia facturables ni operaciones externas con costo.
- Mantener RootRouter como infraestructura independiente, integrada por interfaz versionada.
- Conservar los tres flujos separados (telemetría, provenance, auditoría) y la distinción integridad ≠ veracidad.

## 6. Aceptación y hardening (H1–H3)

Hallazgos verificados en código antes de corregir:

| # | Hallazgo | Evidencia |
|---|---|---|
| H3.1 | El CLI usa `resolved.label` como id de modelo (`modelo @ baseUrl`) | `packages/harness-runtime/src/cli.ts` |
| H2.1 | El motor de selección inyecta `<memoria_recuperada>` y además todo el historial: duplica los items seleccionados | `packages/harness-runtime/src/context/engines.ts` |
| H2.2 | `factsAsOf` resuelve por `recordedAt` e ignora autoridad/evidencia | `packages/harness-runtime/src/process.ts` |
| H2.3 | El kernel no consume lecciones de metacognición | `packages/harness-runtime/src/kernel.ts` |
| H1.1 | El kernel no reserva/liquida presupuesto en el store (solo `TurnBudget` local) | `packages/harness-runtime/src/kernel.ts` |
| H1.2 | La API valida token pero no vincula token→organización | `packages/harness-runtime/src/server.ts` |
| H2.4 | Auditoría/telemetría del CLI siguen en memoria | `packages/harness-runtime/src/cli.ts` |

### Correcciones de la auditoría independiente (commit a1e63f6)

| Punto auditado | Corrección | Commit |
|---|---|---|
| 1. Claim atómico antes de inferir | `claimTurn` con lock local y mutación Convex; `TURN_IN_PROGRESS` si hay lease | `e5f4548` |
| 2. `costUsd` por llamada | costo calculado y guardado en cada `usage` | `e5f4548` |
| 3. Presupuestos/misiones en runner | `missionId` y `delegationBudgetTokens` llegan al kernel | `af68cae` |
| 4. Ports en el runner | composición con provenance, auditoría y telemetría; metacognición en CLI/daemon | `25f9a06` |
| 5. Cuatro grafos al Context Engine | `graphCandidates` + `createGraphContextSource` con permisos/vigencia | `c10e96c` |
| 6. Memoria histórica | ventana anterior al historial reciente | `15afdcb` |

Pendiente explícito: fuente de lecciones de metacognición para el runner del Dashboard (requiere tabla/función Convex, no desplegada).

### H1 — Seguridad y ejecución

- Idempotencia atómica, concurrencia y recuperación ante interrupciones.
- Aislamiento multiusuario y autorización de la API (token→organización).
- Enforcement de presupuesto individual y de familia en el kernel.
- Contabilidad real de inferencia (tokens/caché/costo por modelo).
- Paridad con el runtime anterior (mecanismo `avril parity` + trazas reales).

### H2 — Integración cognitiva

- Corregir duplicación de contexto en RootRouter (historial vs memoria inyectada).
- Recuperación selectiva de memoria histórica con presupuesto.
- Integrar los cuatro grafos al Context Engine (dominio, conocimiento, topología, interacción).
- Conectar metacognición longitudinal al ciclo de ejecución (lecciones como dato).
- Integrar provenance, auditoría y telemetría persistentes.
- Bitemporalidad con autoridad, vigencia y evidencia en la resolución.

### H3 — Consolidación funcional

- Corregir el identificador del modelo en CLI.
- Un mismo runtime para CLI, API, daemon y Dashboard (kernel + adaptadores compartidos).
- Preparar validación de Convex, Docker y continuidad longitudinal.

Cada bloque se acepta con V0–V4; las validaciones que requieren infraestructura se registran y no bloquean los slices offline.

## 7. Integración funcional con Avril Dashboard

Decisión: el CLI conserva el backend local (`JsonStore` + tools básicas) y añade el backend conectado (`--backend convex`), que usa el mismo `runKernelTurn` del Dashboard a través de `/api/harness/turn`. No se duplican store, tools ni memoria.

- **Autenticación y aislamiento**: token de app + wallet + organización; membresía verificada en Convex con `listMyOrganizations`. Sesión y agente se validan contra `orchestrationSessions` y `orchestrationAgents` (organización, sesión no eliminada, agente perteneciente a la sesión).
- **Permisos por agente**: `resolveTurnAgentPolicy` reutiliza `resolveAgentIdentity`, `toolsForAgent` y `selectAgentTools`; una tool fuera del rol/arnés se rechaza antes de inferir.
- **Capacidades reales**: `ToolPort` real sobre `executeAgentTool`/`executeConfirmedAgentTool`, con `harnessType` y `chatId` propagados. Cubre arneses, Extensions, integraciones/MCP, Avril Data y Company Blueprint.
- **Contexto**: RootRouter real (import nativo con `webpackIgnore`), historial reciente + ventana histórica de Convex (`listMessagesForSummary`), grafos reales (Blueprint, Avril Data, topología, provenance, interacción) y metacognición por sesión/agente.
- **Persistencia**: provenance, auditoría y telemetría en `orchestrationEvents` (`harness.*`); consumo en `inferenceUsage` con `latencyMs`/`ok`; idempotencia en `harnessTurns`.
- **Streaming**: `/api/harness/turn` con `stream: true` reenvía los eventos del kernel por SSE; el CLI conserva los indicadores de actividad en tiempo real.
- **Descubrimiento**: `avril orgs`, `avril sessions --org`, `avril agents --org --session`.

Validación funcional real (organización Avril, sesión autorizada, NIM NVIDIA): Company Blueprint (`get_company_blueprint`), Avril Data (`data_query_records`), Extensions (`list_extensions`), integraciones/MCP (`list_integrations`), arnés `prospecting` (`list_activities`), RootRouter y grafos con memoria seleccionada, continuidad entre turnos, aislamiento entre organizaciones y rechazo de tools no permitidas. `harnessTurns` se desplegó únicamente en el deployment **dev**; producción no se tocó.

Pendiente: integración MCP operativa (el catálogo responde; el entorno no tiene OAuth/proveedores configurados), validación de producción y E2E del Dashboard.

## 8. Criterios de aceptación

- Paridad de comportamiento con el camino actual (golden traces P0).
- Compatibilidad: `typecheck`, `build`, suite existente sin cambios de comportamiento.
- Tests offline por slice; sin llamadas externas.
- Checks focalizados al tocar permisos, aislamiento, presupuestos, aprobaciones, persistencia o idempotencia.

## 9. Referencias

- [Arquitectura objetivo](03-arquitectura-objetivo.md)
- [Plan incremental](05-plan-incremental.md)
- [Resultados P0](../../harness/runtime-p0/README.md)
- [Resultados P1](P1-EXTRACTION-RESULTS.md)
- [Checklist](CHECKLIST.md)
