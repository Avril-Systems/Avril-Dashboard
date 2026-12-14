# Avril Harness Runtime 2.0 — SDD operativo

**Estado:** P0–P1 cerrados; slices de P2/P3/P5/P6 implementados y probados offline. P4/P7/P8 y la integración Convex pendientes (ver checklist).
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
| P2 | Kernel de turno portable + adaptador de store local + pruebas | 🔄 kernel y adaptador Convex implementados · paridad route.ts pendiente |
| P3 | CLI (`avril run/chat/replay/doctor`) | 🔄 run/doctor implementados |
| P4 | Daemon (cola, scheduler, reactor) | ⏳ |
| P5 | API `/v1` + SSE | 🔄 endpoint + SSE + serve; OpenAPI pendiente |
| P6 | Contexto v2 (recuperación, artefactos, checkpoints) | 🔄 L1 recuperación con `ContextSelectionProvider`; artefactos/reanudación pendientes |
| P7 | Proceso, bitemporal y grafos | ⏳ |
| P8 | Empaquetado, perfiles y self-host | ⏳ |

**Validación pendiente (no bloquea código):** adaptador Convex real, E2E de la app, inferencia facturable, despliegues. Permanecen en el entorno de pruebas autorizado.

## 5. Criterios de aceptación

- Paridad de comportamiento con el camino actual (golden traces P0).
- Compatibilidad: `typecheck`, `build`, suite existente sin cambios de comportamiento.
- Tests offline por slice; sin llamadas externas.
- Checks focalizados al tocar permisos, aislamiento, presupuestos, aprobaciones, persistencia o idempotencia.

## 6. Referencias

- [Arquitectura objetivo](03-arquitectura-objetivo.md)
- [Plan incremental](05-plan-incremental.md)
- [Resultados P0](../../harness/runtime-p0/README.md)
- [Resultados P1](P1-EXTRACTION-RESULTS.md)
- [Checklist](CHECKLIST.md)
