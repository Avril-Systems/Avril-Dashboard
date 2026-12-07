# Avril — Progreso de consolidación operativa

**SDD:** `docs/SDD_AVRIL_OPERATIONAL_CONSOLIDATION.md`  
**Rama:** `feat/operational-simplification`  
**Baseline inicial:** `f009006` (SDD recuperado de `origin` en `cdd89ac`)  
**Última actualización:** 2026-12-07

> Registro breve de implementación. No es una transcripción del chat. La
> validación integral sigue pendiente de revisión humana del flujo en localhost.

## Estado por slice

| Slice | Estado | Commit | Checks focalizados |
|---|---|---|---|
| S1 — Estado de sesión, consultas y atribución | Implementado · checks focalizados OK | `d0dd759` | `node --test script/operational-consolidation-check.mjs` (10/10), parse check de archivos tocados, `git diff --check` |
| S2 — Team limpio y operación directa | Pendiente | — | — |
| S3 — Runs y trazabilidad real | Pendiente | — | — |
| S4 — Misiones, presupuesto y artefactos | Pendiente | — | — |

## S1 — Estado de sesión, consultas y atribución

**Implementado**

- `listHarnessActivities` aplica organización/sesión/arnés/estado/agente y
  `before` en la consulta (`filter`) antes de `take`; la rama con `sessionId`
  usa el índice `by_session_createdAt`. No hay `take` seguido de filtro.
- Validación servidor de que la sesión pertenece a la organización antes de
  leer; se conserva el alcance autorizado de la consola S00 sin organización.
- Regla única de atribución en `src/lib/activityAttribution.ts`: `agentKey`
  persistido primero; fallback por carril sólo con un agente inequívoco y
  marcado; `createdBy` nunca se usa como ejecutor. Carril y autor se muestran
  por separado.
- Las nuevas asignaciones aceptan `agentKey`; el servidor valida que el agente
  pertenezca a la sesión y que su arnés coincida con el carril. Las
  asignaciones manuales por arnés siguen funcionando sin `agentKey`.
- Team y el organigrama comparten una sola lectura de actividades por sesión
  (`useSessionActivities`), sin `includeResult`; se descartan respuestas de la
  sesión anterior y no se sondea con la pestaña oculta.
- La membresía del agente ya no se infiere del estado de su última ejecución:
  un agente completado/error sigue visible. El trabajo actual sale de
  `queued`/`running`; el último resultado se etiqueta aparte.
- Runs muestra ejecutor verificable, carril y autor solicitante por separado.

**Pruebas ejecutadas**

- `node --test script/operational-consolidation-check.mjs` → 10/10 PASS:
  dos sesiones intercaladas con volumen ajeno, aislamiento cross-org, scope
  antes del límite, paginación `before`, atribución explícita, arnés ambiguo,
  fallback por carril, agente genérico, estado actual vs. completado y nombres
  humanos.
- Parse/syntax check con `typescript.transpileModule` sobre los 10 archivos
  TS/TSX tocados → OK.
- `git diff --check` → OK.

**Pendientes / notas**

- No se ejecutó typecheck global, build ni suites completas (protocolo §5.1).
- La validación de índices contra un deployment dev queda para la validación
  integral; no se hizo push ni migración.
- `docs/P2_AVRIL_WORKFLOWS.md` permanece sin trackear y fuera de los commits.
