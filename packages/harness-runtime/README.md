# @avril/harness-runtime

Kernel de turno portable y adaptadores de host (store local, modelos).

## Kernel

`runTurn(command, deps)` emite eventos y ejecuta:

1. `StorePort.getSession` / `listMessages` / `appendMessage` (usuario)
2. contexto base: system + historial + mensaje
3. `TurnBudget.reserve` antes de cada inferencia
4. `ModelPort.call` (con tools nativas)
5. `ToolPort.describe/execute`; escrituras requieren `policy.allowWrites`
6. `StorePort.writeCheckpoint` tras cada paso
7. `AuditPort.append` (metadata-only) y `ProvenancePort.record` (unidades)
8. cierre con `TurnBudget.summary()`

El kernel **no** decide aprobaciones fuera de "escritura rechazada sin
`allowWrites`", **no** valida esquemas (eso es del `ToolPort`) y **no** lleva el
ledger de misiones (eso es del store). Esas fronteras son deliberadas.

## Store local

`JsonStore.open(path)` implementa `StorePort` con un JSON atómico. `path = null`
da un store en memoria para pruebas. **No** es el store de producción: el
adaptador Convex vive en la app y se valida en entorno aislado.

## Pruebas

```bash
npm run runtime:test
```

Cubren: turno simple con provenance/auditoría, loop de tool con checkpoint,
escritura sin aprobación rechazada, parada por presupuesto del turno y
persistencia/reapertura del `JsonStore`.

## Pendiente fuera de P2

- Adaptador Convex (`StorePort`) y paridad de golden traces contra `route.ts`.
- Modelo OpenAI-compatible (se añade en P3 con la CLI).
- Idempotencia de turno (la aporta el store de producción).
