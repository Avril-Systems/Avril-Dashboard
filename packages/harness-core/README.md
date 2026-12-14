# @avril/harness-core

Núcleo puro de Avril Harness: presupuesto, contexto, cierre de turno y las
interfaces de los puertos. Sin Next, sin Convex, sin red y sin `node:*`.

## Qué contiene

| Ruta | Origen | Nota |
|---|---|---|
| `src/budget/turnBudget.ts` | `src/modules/memory/budget.ts` | `TurnBudget`, reserva de síntesis, calibración |
| `src/budget/cost.ts` | `src/modules/memory/cost.ts` | `inferenceCostUsd` |
| `src/budget/config.ts` | `src/modules/memory/config.ts` | `readMemoryConfig` |
| `src/context/memory.ts` | `src/modules/memory/context.ts` | Ventana, compactación, bloques de memoria |
| `src/turn/turnClosing.ts` | `src/modules/agents/turnClosing.ts` | Textos de cierre por motivo |
| `src/turn/toolErrors.ts` | `src/modules/agents/toolErrors.ts` | Saneamiento de errores |
| `src/budget/familyBudget.ts` | nuevo (P1) | Cálculo de familia; **sin enforcement** |
| `src/ports/*` | nuevo (P1) | Interfaces y fakes de prueba |

## Compatibilidad

Los módulos movidos conservan un re-export en su ruta original
(`src/modules/memory/*`, `src/modules/agents/turnClosing.ts`). Ningún consumidor
actual cambia de import; la fuente de verdad es este paquete.

## Puertos

`StorePort`, `ModelPort`, `ToolPort`, `TelemetryPort`, `ProvenancePort`,
`AuditPort` y `ContextSelectionProviderV1` (reexportado de contratos).

`src/ports/fakes.ts` ofrece implementaciones en memoria para pruebas de
contrato. `fakeHash` **no es criptográfico**: es determinista y sin
dependencias, para que el kernel no arrastre `node:crypto`.

## Regla de pureza

`harness-core` no importa `next`, `convex`, `react` ni `node:*`. Se verifica en
CI por revisión del grafo de imports y por `tsc`. Los adaptadores viven fuera.
