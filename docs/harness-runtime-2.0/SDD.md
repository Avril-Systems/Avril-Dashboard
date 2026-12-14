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
| P4 | Daemon (cola, scheduler, reactor) | 🔄 cola/leases/scheduler/CLI daemon; heartbeat pendiente |
| P5 | API `/v1` + SSE | 🔄 endpoint + SSE + serve; OpenAPI pendiente |
| P6 | Contexto v2 (recuperación, artefactos, checkpoints) | 🔄 L1 + RootRouter, artefactos y reanudación; A/B pendiente |
| P7 | Proceso, bitemporal y grafos | 🔄 procesos/bitemporal/grafo de proceso; endpoints y otros grafos pendientes |
| P8 | Empaquetado, perfiles y self-host | 🔄 Dockerfile mínimo; perfiles/doctor pendientes |

**Validación pendiente (no bloquea código):** adaptador Convex real, E2E de la app, inferencia facturable, despliegues. Permanecen en el entorno de pruebas autorizado.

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

## 6. Criterios de aceptación

- Paridad de comportamiento con el camino actual (golden traces P0).
- Compatibilidad: `typecheck`, `build`, suite existente sin cambios de comportamiento.
- Tests offline por slice; sin llamadas externas.
- Checks focalizados al tocar permisos, aislamiento, presupuestos, aprobaciones, persistencia o idempotencia.

## 7. Referencias

- [Arquitectura objetivo](03-arquitectura-objetivo.md)
- [Plan incremental](05-plan-incremental.md)
- [Resultados P0](../../harness/runtime-p0/README.md)
- [Resultados P1](P1-EXTRACTION-RESULTS.md)
- [Checklist](CHECKLIST.md)
