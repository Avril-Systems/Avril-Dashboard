# P1 — Extracción de contratos, módulos puros y puertos

- **Estado:** ejecutado y verificado en `feat/avril-harness`.
- **Alcance:** recomendaciones 1–4 aprobadas. Extracción mecánica; **sin P2**, sin infraestructura nueva, sin backfills y sin tocar `main` ni producción.
- **Base:** P0 (`harness/runtime-p0/`, digest anterior `3c96f53…`).

---

## 1. Qué se extrajo

### 1.1 `packages/harness-contracts` (nuevo, 832 líneas)

Contratos puros, sin I/O y sin dependencias de host:

| Archivo | Contenido |
|---|---|
| `version.ts` | `CONTRACTS_VERSION = 1.0.0` y política MAJOR/MINOR/PATCH |
| `scope.ts` | `Scope`, `Actor`, `ACTOR_KINDS` |
| `events.ts` | `TraceEvent`, `EVENT_TYPES`, `TRACE_VERSION = 1.0.0` |
| `context.ts` | Componentes de contexto, `sumComponents`, `componentShares`, `AuthorizedBudget`, `BudgetDecision` |
| `usage.ts` | `Pricing`, `UsageRow`, `UsageSummary`, `InferenceCallKind` |
| `metrics.ts` | `TurnStopReason`, `TurnMetrics` y sus familias |
| `provenance.ts` | `KnowledgeUnit` con `epistemic`, validadores, `isValidAt`, `isVerified` |
| `audit.ts` | `AuditRecord`, `AuditChain`, `AnchorProvider`, `AUDIT_FORBIDDEN_KEYS` |
| `tool.ts` | `AgentToolDef<Name>` genérico (el catálogo fija el nombre) |
| `contextSelection.ts` | `ContextSelectionProviderV1` versionado (frontera RootRouter) |
| `budget.ts` | Tipos de presupuesto de familia |

### 1.2 `packages/harness-core` (nuevo, 1.693 líneas)

Movidos con `git mv` (historia preservada) y sin cambios de lógica:

| Antes | Ahora | Líneas |
|---|---|---:|
| `src/modules/memory/budget.ts` | `src/budget/turnBudget.ts` | 284 |
| `src/modules/memory/cost.ts` | `src/budget/cost.ts` | 41 |
| `src/modules/memory/config.ts` | `src/budget/config.ts` | 107 |
| `src/modules/memory/context.ts` | `src/context/memory.ts` | 388 |
| `src/modules/agents/turnClosing.ts` | `src/turn/turnClosing.ts` | 71 |
| `src/modules/agents/toolErrors.ts` | `src/turn/toolErrors.ts` | 96 |

Nuevo en P1:

- `src/budget/familyBudget.ts` — cálculo de familia, `enforcement: 'none'`.
- `src/ports/*` — 7 interfaces + DTOs + fakes de prueba.
- `src/index.ts` — superficie pública.

### 1.3 Compatibilidad

Cada ruta original conserva un **shim de re-export**:

```ts
// src/modules/memory/budget.ts
export * from '../../../packages/harness-core/src/budget/turnBudget.ts';
```

Ningún consumidor actual cambia de import. Los shims son temporales: se retiran
cuando P2 migre los imports (decisión abierta, no de P1).

---

## 2. Provenance: cinco clases y verificación separada

Por la precisión aprobada, `KnowledgeUnit` ahora declara:

```ts
epistemic: {
  type: 'evidence' | 'observation' | 'claim' | 'interpretation' | 'derived';
  trust: 'confirmed' | 'researched' | 'hypothesis' | 'untrusted';
  verification: {
    status: 'unverified' | 'verified' | 'refuted' | 'inconclusive';
    method: string;            // execution | human_attestation | source_check | none
    verifiedBy?: Actor;
    verifiedAt?: string;
  };
};
```

Reglas implementadas en `validateKnowledgeUnit` / `validateKnowledgeGraph`:

1. `epistemic` es obligatorio; sin él la unidad no valida.
2. `status = 'verified'` exige `verifiedBy` y `verifiedAt`.
3. Un `contentHash` válido con `status = 'unverified'` **valida** y **no** cuenta como verificado (`isVerified` → `false`).
4. Una unidad superseded debe tener `validTo`.
5. Las derivaciones deben apuntar a unidades existentes y del mismo tenant.

Ver ADR-0002: [`docs/harness-runtime-2.0/adr/0002-provenance-epistemic-model.md`](../../docs/harness-runtime-2.0/adr/0002-provenance-epistemic-model.md).

**P0 se alineó al contrato:** sus unidades ahora llevan `contractsVersion` y
`epistemic`, y la validación delega en `validateKnowledgeGraph`. Consecuencia:
la línea base se regeneró y **el digest cambió por diseño** de `3c96f53…` a
`c3c24eb…` (el payload de `knowledge.recorded` entra en el hash de la traza).

---

## 3. Puertos definidos (interfaces, sin adaptadores)

| Puerto | Métodos | Adaptador futuro |
|---|---|---|
| `StorePort` | sesión, mensajes, resumen, checkpoint, tool call, uso, reserva/liquidación, propuestas, eventos | Convex (P2) |
| `ModelPort` | `call`, `capabilities` | Venice/DeepSeek/NIM/OpenAI-compat |
| `ToolPort` | `describe`, `execute` | catálogo actual + MCP |
| `TelemetryPort` | `span`, `record`, `traceEvent?` | JSONL (P0) / OTel |
| `ProvenancePort` | `record`, `link`, `get`, `neighborhood` | Convex/JSONL |
| `AuditPort` | `append`, `chain`, `anchor` | cadena local / Celo opcional |
| `ContextSelectionProviderV1` | `select` | **RootRouter externo** |

`src/ports/fakes.ts` incluye `InMemoryStore`, `FakeModel`, `FakeToolExecutor`,
`FakeSelectionProvider`, `NullSelectionProvider`, `InMemoryTelemetry`,
`InMemoryProvenance` e `InMemoryAudit`. `fakeHash` no es criptográfico y está
marcado como tal; el SHA-256 sigue en telemetría/auditoría.

---

## 4. Frontera RootRouter

`ContextSelectionProviderV1` (contratos, versión 1.0.0):

- **Entrada:** scope, query, candidatos (id, texto, kind, timestamp, hash), `tokenBudget`, `maxItems`, política opcional (`annThreshold`, `mmrLambda`, `recencyBoost`, `pathPrefix`).
- **Salida:** ids seleccionados con score, identidad del proveedor (`name`, `version`, `traceId?`), `degraded`.
- **Compatibilidad:** `providerVersion` distinto ⇒ error de validación; nunca degradación silenciosa.

Verificado: **0 imports de RootRouter** en `packages/`; el kernel funciona con
`FakeSelectionProvider` y con `NullSelectionProvider` (degradación a sin recall).

---

## 5. Presupuesto de familia (diseño, sin enforcement)

`computeFamilyBudget` suma padre + delegaciones y expone `overParentBudget` /
`overGlobalBudget`, pero **no bloquea**: el contrato fija `enforcement: 'none'`.

Reproducción de S4 con el cálculo nuevo:

| Concepto | Valor |
|---|---:|
| Padre consumido | 30.000 |
| Delegación completada (input) | 30.000 |
| Delegación completada (output) | 1.200 |
| **Familia consumida** | **61.200** |
| Tope del padre | 48.000 |
| Tope global | 96.000 |
| `overParentBudget` | **true** |
| `overGlobalBudget` | false |
| `enforcement` | `none` |

Una delegación `queued` no cuenta; `cancelled` tampoco; `running/completed/
failed/blocked` sí (un fallo puede haber gastado tokens).

---

## 6. Verificación

| Check | Resultado |
|---|---|
| `npm run typecheck` | verde |
| `npm run build` (Next) | **verde** — los shims y los paquetes compilan en el build real |
| `npm run harness:test` | **21/21** (10 P0 + 11 P1) |
| `npm run p0:verify` | reproducible, digest `c3c24eb…` |
| Imports de RootRouter en `packages/` | 0 |
| `main` / producción / VPS | sin cambios |

Pruebas P1 (`harness/runtime-p0/test/p1-contracts.test.mjs`):

1. versión de contratos y cinco tipos epistémicos;
2. hash válido no implica verificación;
3. verificación sin actor es inválida;
4. unidad sin `epistemic` no valida;
5. grafo exige `validTo` al superseder y referencias existentes;
6. la interfaz de selección rechaza versión distinta;
7. fake determinista y `null` degrada;
8. presupuesto de familia reproduce S4 y no enforcea;
9. los fakes componen sin red ni persistencia;
10. shims y núcleo exportan la misma implementación (identidad de referencia);
11. las unidades de P0 validan contra el contrato v1.

---

## 7. Bloqueos reales (no se forzaron)

| Bloqueo | Por qué | Qué haría falta |
|---|---|---|
| `toolSchema.ts` y `toolSelection.ts` **no** se movieron | `toolSchema` importa en runtime `convex/lib/blueprint.ts` (validación de dominio) y `toolCatalog` (tipos). Moverlo arrastraría Convex al núcleo o cambiaría su API. | Extraer los tipos/validadores de Blueprint a contratos (P2) y decidir si el validador de secciones es dominio o tooling |
| Paquetes sin *workspaces* npm | Añadir workspaces cambia instalación y lockfile; P1 no debe tocar la cadena de build. | Decisión de empaquetado en P8 o antes si P2 lo necesita |
| Shims de compatibilidad | Retirarlos es un cambio de imports en ~10 archivos; se hará cuando P2 migre los consumidores. | P2 |
| Backfill de provenance | Prohibido en P1. Solo se definió la política. | P2/P3 con entorno autorizado |
| Checks que requieren Convex | No se ejecutaron: escribirían en el deployment de desarrollo. | Entorno de pruebas aislado autorizado |

---

## 8. Criterios de salida de P1

- [x] Contratos v1 en TypeScript, sin dependencias de host.
- [x] Seis módulos puros extraídos con shims y sin cambio de comportamiento.
- [x] Siete puertos definidos; cero adaptadores de producción.
- [x] Frontera RootRouter versionada, sin copia.
- [x] Provenance con cinco clases epistémicas y verificación separada.
- [x] Presupuesto de familia calculado, sin enforcement.
- [x] Telemetría, provenance y auditoría separados en contratos y puertos.
- [x] 21 pruebas verdes + typecheck + build.
- [ ] Migrar consumidores a imports del paquete y retirar shims → **P2**.

---

## 9. Siguiente paso (no ejecutado)

P2 propuesto: adaptador `StorePort` sobre Convex, `TurnRecorder` en modo
`shadow` y extracción del turno fuera de `route.ts`, con paridad de golden
traces. Requiere aprobación explícita; P1 no lo adelanta.
