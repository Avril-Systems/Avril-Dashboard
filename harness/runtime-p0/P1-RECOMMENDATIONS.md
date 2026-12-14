# P1 — Recomendaciones concretas (derivadas de la línea base P0)

> **Estado:** recomendaciones 1–4 ejecutadas el 2026-12-14. Resultados, pruebas y bloqueos en [`docs/harness-runtime-2.0/P1-EXTRACTION-RESULTS.md`](../../docs/harness-runtime-2.0/P1-EXTRACTION-RESULTS.md). Las recomendaciones 5–12 quedan como guía para P2.

**Fase P1 del plan:** extracción de módulos puros y contratos, **sin cambio de comportamiento**.
**Regla:** si una recomendación cambia lo que el runtime hace, no es P1: es P2 o posterior.

---

## 0. De hallazgo P0 a acción P1

| Hallazgo P0 | Acción P1 |
|---|---|
| El presupuesto real se puede reutilizar sin build (Node type-stripping) | Formalizarlo como paquete y congelar el contrato |
| La traza encadenada detecta manipulación y es determinista | Convertirla en esquema versionado y fixture de CI |
| Provenance y auditoría se mantienen separadas y sin contenido | Fijar fronteras de paquete y lint de dependencias |
| El gasto del hijo no se imputa al padre (S4, familia 60k vs 48k) | Diseñar el ledger de familia (sin enforcement aún) |
| La recuperación actual es 0% para evidencia antigua (S3/S6) | Definir el puerto de selección de contexto (RootRouter externo) |
| Menos tokens no implica éxito (S5) | Métrica de capacidad en el contrato, no solo coste |
| El checkpoint evita re-ejecución solo si se escribe antes de la interrupción (S2) | Documentar la semántica de checkpoint y el punto de escritura |

---

## 1. Contratos versionados en TypeScript

**Qué:** crear `@avril/harness-contracts` con los esquemas de P0 portados a TS: `TraceEvent`, `UsageRow`, `ContextBreakdown`, `KnowledgeUnit`, `AuditRecord`, `TurnMetrics`, `Scenario`.

**Por qué:** hoy los esquemas viven en `.mjs` y en docs; sin un contrato tipado, P2 inventará otro.

**Cómo:** un archivo por dominio, sin dependencias de runtime; `version` explícita (`p0.1` → `1.0.0` al estabilizar); validadores puros (sin Zod si se quiere evitar dependencia nueva; Zod ya está en el repo).

**Aceptación:** el runner P0 importa los tipos desde el paquete (no duplica literales); `tsc --noEmit` cubre el paquete; un test valida que un evento desconocido falla.

**Riesgo si se omite:** dos contratos divergentes (el de P0 y el de P2) y pérdida de la línea base.

---

## 2. Extraer el núcleo puro existente (sin reescribirlo)

**Qué:** mover a `@avril/harness-core` (o reexportar) los módulos que ya son puros:

- `src/modules/memory/budget.ts` (`TurnBudget`, `withAuthorizedTurnBudget`, `estimatePromptTokens`)
- `src/modules/memory/cost.ts` (`inferenceCostUsd`, `readInferencePrices`)
- `src/modules/memory/context.ts` (estimación, `selectRecentMessages`, `decideCompaction`, saneo)
- `src/modules/agents/toolSchema.ts`, `toolSelection.ts`
- `src/modules/agents/turnClosing.ts`, `toolErrors.ts`

**Por qué:** son la base del kernel y ya están probados; moverlos no cambia comportamiento.

**Cómo:** paquete con `exports` explícitos; `tsconfig` paths; los consumidores actuales (`route.ts`, `executeAgentTool.ts`, `script/*`) cambian el import, no la lógica. Prohibido tocar firmas en P1.

**Aceptación:** `npm run typecheck` y los 54 checks en verde; diff de comportamiento vacío (misma respuesta en los 100 traces de P0); `harness-core` no importa `convex`, `next`, `react` ni `node:*` (regla de lint).

---

## 3. Puertos: interfaces antes de implementaciones

**Qué:** definir en `@avril/harness-core` las interfaces de P2, **sin implementarlas**:

| Puerto | Métodos mínimos | Adaptador futuro |
|---|---|---|
| `StorePort` | getSession, listMessages, getSummary, appendMessages, writeCheckpoint, recordToolCall, recordUsage, reserveBudget, settleBudget, createProposal, claimProposal, appendEvent | Convex |
| `ModelPort` | call, capabilities | Venice/DeepSeek/NIM/OpenAI-compat |
| `ToolPort` | describe, execute | catálogo actual + MCP |
| `TelemetryPort` | span, record | JSONL (P0) / OTel |
| `ProvenancePort` | record, link | Convex/JSONL |
| `AuditPort` | append, anchor | cadena local / Celo opcional |
| `ContextSelectionProvider` | select, record | **RootRouter externo** |

**Aceptación:** interfaces documentadas con JSDoc; un test de contrato con implementaciones falsas (`FakeStore`, `FakeModel`) que ejecute un turno mínimo de P0; ningún adaptador real en P1.

---

## 4. Frontera RootRouter (decisión aprobada)

**Qué:** `ContextSelectionProvider` con este contrato:

```ts
select(input: {
  scope: { organizationId: string; processId?: string; sessionId?: string; agentKey?: string };
  query: string;
  candidates: Array<{ id: string; text: string; kind: string; timestamp?: string }>;
  tokenBudget: number;
  maxItems: number;
}): Promise<{ selected: Array<{ id: string; score: number }>; providerTraceId?: string }>;
```

**Por qué:** RootRouter sigue siendo infraestructura independiente. Avril no copia su selector ni su store; solo define qué necesita y consume la respuesta.

**Cómo:** P1 entrega la interfaz y un `FakeSelectionProvider` (léxico simple, solo para tests). La integración real (SDK en proceso o servicio) es P2+, con su propio ADR y sin acoplar el kernel.

**Aceptación:** búsqueda en el repo: **0** imports de RootRouter en `harness-core`; el contrato no menciona tipos de RootRouter; un test demuestra que el kernel funciona con el provider falso y con `null` (degradación).

**Nota:** esto **reclasifica** la recomendación R1 del documento 04 ("vendorizar el selector"). Queda explícitamente no adoptada.

---

## 5. Separación física de los tres flujos

**Qué:** paquetes o directorios separados y **un solo escritor** por flujo:

```
telemetry/   (traza, uso, breakdown)
provenance/  (unidades, derivaciones)
audit/       (acciones, cadena, anclaje)
```

**Por qué:** P0 demostró que la separación es viable y barata; mezclarla después es una migración de datos.

**Cómo:** dependencia unidireccional: `provenance → canonical`, `audit → canonical`; `audit` no importa `provenance` ni `telemetry`. Regla de lint que lo impide.

**Aceptación:** test de dependencias (grafo de imports); test que serializa una auditoría y verifica que no contiene claves de contenido (`content`, `text`, `prompt`, `args`).

---

## 6. Auditoría y anclaje opcional

**Qué:** llevar a producción el algoritmo de P0 (hash chain por turno) con `anchorRoot` detrás de un puerto. `provider: 'none'` por defecto; `celo` documentado y deshabilitado.

**Por qué:** el usuario aprobó conservar la posibilidad de anclaje sin ejecutarlo. Un anclaje que sube contenido o métricas de uso incumple el DPA.

**Cómo:** `AuditPort.append(record)` y `AuditPort.anchor(rootHash)`; el export `GET /v1/turns/{id}/proof` (P5) devuelve la cadena y el root. Nada de red en P1.

**Aceptación:** test de manipulación (alterar un registro invalida la cadena); test de que `anchor('celo')` no hace red y devuelve `anchored: false`.

---

## 7. Instrumentación en modo `shadow` (diseño, no wiring)

**Qué:** `HARNESS_TRACE=off|shadow|on`, con semántica:

- `off`: no se escribe nada (default en producción hasta P2).
- `shadow`: se graba traza/uso/breakdown **localmente** (JSONL), no se altera la respuesta ni se escribe en Convex.
- `on`: además se persiste en las tablas existentes.

**Por qué:** P2 necesita comparar el camino viejo y el nuevo sin riesgo; `shadow` es la red de seguridad.

**Cómo:** en P1 solo el **recorder TS** y el adaptador de archivos; el flag se conecta en P2. Sin cambios en `route.ts`.

**Aceptación:** alimentar el recorder con un trace de P0 produce el mismo digest y las mismas métricas; test de que `off` no escribe archivos.

---

## 8. Golden traces y CI

**Qué:** congelar `baseline/baseline.json` como fixture; `p0:verify` y `p0:test` en CI.

**Por qué:** es la única defensa objetiva contra "mejoró" sin números.

**Cómo:** job de CI que falla si cambia un digest o una métrica; ritual documentado para actualizar la línea base (cambio de escenario o de contrato, nunca "porque falló").

**Aceptación:** PR de prueba que altera un escenario → CI rojo; PR que no cambia nada → CI verde.

---

## 9. Ledger de presupuesto de familia (diseño aditivo)

**Qué:** añadir a `agentMissions` / `agentDelegations` campos de lectura para el gasto agregado de la familia (`familyInputTokens`, `familyCostUsd`, `globalBudgetTokens`) y una vista que lo calcule. **Sin enforcement en P1.**

**Por qué:** S4 mostró 60k de familia con tope de 48k en el padre y cero agotamientos. Antes de bloquear, hay que medir en producción cuántas familias lo superan.

**Cómo:** migración aditiva; cálculo desde tokens ya registrados; reporte por sesión/misión.

**Aceptación:** el reporte reproduce el 60k del escenario; no se rechaza ninguna operación; rollback = ignorar campos.

**P2 (no P1):** enforcement con reserva previa al `delegate_to_agent` y estado `uncertain` si el hijo no liquida.

---

## 10. Política de backfill de provenance (metadata-only)

**Qué:** definir cómo se crean unidades para datos existentes (mensajes, `agentToolCalls`, artefactos, decisiones del Blueprint) **sin copiar contenido**: id determinista, `contentHash`, origen, autoría, temporalidad, evidencia.

**Por qué:** el provenance "desde el diseño" no puede empezar solo con datos nuevos; pero copiar contenido ya almacenado duplicaría datos y ampliaría el perímetro de privacidad.

**Cómo:** script de dry-run que cuenta unidades por tabla/tenant; ejecución idempotente por `id`; scope por organización; no toca tablas existentes.

**Aceptación:** dry-run con conteos y cero escrituras; test de idempotencia (dos pasadas = mismas unidades); ninguna unidad contiene texto.

---

## 11. Mover el arnés de escenarios a `@avril/harness-bench`

**Qué:** empaquetar runner, métricas e informe; conservar los 6 escenarios como suite inicial y añadir 4:

- `research` (arnés de investigación con evidencia primaria),
- aprobaciones y propuestas (una sola ejecución),
- aislamiento multi-tenant (org A no ve B),
- handoff (cambio de titular a mitad de proceso).

**Por qué:** el benchmark es el instrumento de aceptación de P6/P7; debe vivir fuera del producto y ser reproducible por terceros.

**Aceptación:** `p0:baseline` y `p0:verify` funcionan desde el paquete; el informe incluye coste por corrida y configuración.

---

## 12. Criterios de salida de P1 (go/no-go)

P1 se acepta solo si:

- [ ] `npm run typecheck` en verde.
- [ ] Los 54 checks existentes en verde (no se tocó comportamiento).
- [ ] `npm run p0:verify` reproducible y `npm run p0:test` 10/10.
- [ ] `harness-core` sin imports de host (lint en CI).
- [ ] Cero imports de RootRouter en el kernel; contrato `ContextSelectionProvider` probado con fake.
- [ ] `route.ts` intacto (diff vacío en P1).
- [ ] ADR de las cuatro decisiones aprobadas mergeado.
- [ ] Baseline congelada y documentada la forma de actualizarla.

---

## 13. Lo que NO se hace en P1

| Tentación | Por qué no |
|---|---|
| Instrumentar `route.ts` | Es P2; requiere paridad de trazas y flag |
| Implementar el `StorePort` de Convex | Es P2; en P1 solo interfaz |
| Absorber o copiar RootRouter | Decisión aprobada: infraestructura independiente |
| Enforcear el presupuesto de familia | Cambia comportamiento; primero medir |
| Escribir provenance en producción | Requiere backfill y política de retención |
| Añadir Celo | Sin red, sin llaves, sin costo en P1 |
| Migrar el Dashboard a `/v1` | Es P5 |
| Reemplazar Convex | Fuera de alcance del plan |

---

## 14. Estimación

| Recomendación | Esfuerzo |
|---|---|
| 1. Contratos TS | M |
| 2. Extraer núcleo puro | M |
| 3. Puertos + fakes | M |
| 4. Frontera RootRouter | S |
| 5. Separación de flujos | S |
| 6. Auditoría + anclaje | S |
| 7. Recorder `shadow` (sin wiring) | S |
| 8. CI golden traces | S |
| 9. Ledger de familia (diseño) | S |
| 10. Backfill policy | S |
| 11. Bench package | M |
| **Total** | **~10–14 días-persona** |

Cabe en el tramo P1 del plan (~10 días) sin tocar el camino vivo.
