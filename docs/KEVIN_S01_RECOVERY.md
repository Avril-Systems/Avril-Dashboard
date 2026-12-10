# Recuperación selectiva S01 — Kevin (`prueba-s01-final` @ `3ac1af4`)

**Fecha:** 2026-12-10 · **Base:** `main` @ `8849d22` · **Rama de integración:** `feat/kevin-s01-recovery`

Este documento cierra la auditoría de la rama de Kevin y registra qué se recuperó,
qué se descartó y qué queda pospuesto. **No es un merge**: se reimplementaron piezas
pequeñas sobre la arquitectura actual de main (Convex + cola durable + worker).

## 1. Decisión

Main es canónico. La rama de Kevin es main + 28 commits, de los cuales ~90% ya está
en main o quedó obsoleto tras el merge `8d864d1` (que descartó ~1044 líneas propias).
Se recuperó **solo lo que main no tenía y sigue siendo útil**, sin tocar esquemas,
rutas ni contratos compartidos.

## 2. Compatibilidad con cambios concurrentes (verificado antes de integrar)

| Comprobación | Resultado |
|---|---|
| `origin/main` | Sin cambios: `8849d22`, 0 commits por delante/detrás al iniciar |
| `origin/feat/s01-mcp` | Avanzó a `5410dcf` **solo con documentación** (`docs/S01-EXTENSIONS-CLOSEOUT.md`) |
| Solapamiento de archivos | Ninguno: los últimos commits de main sobre los archivos tocados son ≤ 2026-12-08 y no hay ramas concurrentes editándolos |
| Contratos compartidos | Intactos: no se modificó `convex/*`, `schema.ts`, rutas API ni tipos de actividades |
| Riesgo detectado | El closeout de `feat/s01-mcp` certifica `GET/POST /api/orchestration/swarmy/extensions`, rutas que **solo existen en la rama de Kevin**. Su evidencia corresponde al deployment de esa rama, no a main (ver §6) |

## 3. Recuperado

### R1 — Observabilidad persistida de ejecuciones de capacidad

| Archivo | Cambio |
|---|---|
| `script/harness-activity-adapters.mjs` | `summary` de éxito incluye `provider` (you.com, exa, nativo, host) y `requestId`; los fallos llevan metadatos `errorKind`, `errorSource`, `httpStatus`, `rpcCode`, `provider`, `code` |
| `script/harness-worker.mjs` | Al cerrar una actividad fallida persiste esos metadatos como `result.summary` |

No se cambió el contrato: `completeHarnessActivity` ya acepta `result` (`v.any()`) para
cualquier estado, y `resultSummaryOf` ya extrae `result.summary`.

### R2 — Normalización de ejecuciones y redacción

`src/lib/extensionRunsView.ts` (nuevo, lógica pura, sin React ni red):

- Un `completed` con `errorKind`/`isError` del proveedor se muestra como **fallo** y no como éxito (HTTP 200 incluido), con nota explícita.
- Normaliza errores del worker (`mcp_call_failed:rate_limited:…`, `extension_denied:<code>`, `fetch_blocked:<code>`, `auth_required`, …) a `errorKind`/`errorSource`/`code` legibles, sin exponer el prefijo de máquina.
- Redacción por clave (`token`, `secret`, `authorization`, …) y por patrón (`sk-…`, `Bearer …`, JWT, `token=…`), correos y credenciales en URLs.
- Campos ausentes quedan `undefined`: no se inventan estados ni metadatos.

### R3 — UI: estados honestos y backoff 429

`src/components/office/AgentExtensionsPanel.tsx`:

- Badge de ejecución con etiquetas `OK / Error / Rechazada / En cola / En ejecución / Cancelada / Sin estado` y tono propio; ya no reutiliza el badge de la actividad cruda.
- Muestra `latencyMs`, HTTP, proveedor, `errorKind`, `errorSource`, `rpcCode`, `code` y `requestId` solo si existen, más la nota de "HTTP 200 con error".
- Ante **429** en cualquiera de las tres pestañas: aviso, botón deshabilitado con cuenta atrás y **reintento automático a los 60 s** (sin polling continuo). La pestaña de contrato sí puede devolver 429 hoy; las otras dos quedan cubiertas de forma defensiva.

### R4 — Pruebas

`script/extension-runs-view-check.mjs` (nuevo, `node --test`, 16 casos): éxito, `completed` con error del proveedor, `blocked/failed/queued/running/cancelled`, estado desconocido, normalización de las cinco familias de prefijos, campos ausentes, `rpcCode` no numérico, redacción de tokens/correos, `safeHttpUrl`.

Registrado en `package.json`:

- `npm run extensions:runs:view` — solo la vista.
- `npm run extensions:check` — ahora ejecuta política + vista (32 pruebas).

### R5 — Documentación de Soporte

`docs/SOPORTE_HARNESS_VALIDATION.md`: evidencia del arnés de Soporte de Kevin
(triaje de tickets e incidentes, 60/60 del arnés, límites y riesgos), condensada y
con el estado de revalidación en main.

## 4. Descartado

| Pieza de la rama | Motivo |
|---|---|
| `app/api/orchestration/swarmy/extensions/*` y `src/lib/swarmyExtensions.ts` | Llaman a cuatro funciones Convex eliminadas (`359eb1c`); main ya tiene `/api/orchestration/extensions/*` con modelo de organización/sesión y cola durable |
| `src/lib/sharedMcpExecutor.ts`, `sharedMcpToolExecutor.ts` | Sustituidos por `mcpClient` + `runExtensionInvocation`; sus tests mockeaban `globalThis.fetch`, seam que main ya no usa |
| `script/s01-extensions-check.mjs` | E2E destructivo sobre staging, imposible en HEAD y con UTF-8 corrupto |
| `script/demo/swarmy-s01-chat-youcom-dryrun.mjs` | Contrato de chat de main incompatible (`extensionKey`/cola vs `extensionId` síncrono) |
| `src/lib/agentExtensionsFixtures.ts` y el ejemplo simulado | Política de main: sin datos simulados en el panel |
| `src/types/server-only.d.ts` | Next ya aliasa `server-only`; main no importa ese módulo |
| `docs/SWARMY-S01-BACKEND.md` | Describe endpoints inexistentes; markdown roto (sección duplicada) |
| `docs/SWARMY-S01-DASHBOARD.md` | Afirma una integración en `office/page.tsx` que el merge borró |
| `AgentNodeDetail.tsx` como unidad | Redundante con `AgentExtensionsPanel` y acoplado a `tenant/workspace`, `harnessOrigin`/`codeUrl` (campos que main no tiene) |

## 5. Pospuesto (con plan)

| Tema | Por qué no ahora | Plan |
|---|---|---|
| **`propose_extension_write`** | Requiere habilitar escrituras externas en la política (`convex/lib/extensionPolicy.ts` + `extensions.ts`), hoy bloqueadas con `write_requires_proposal`. Es un cambio de contrato de seguridad y merece diseño explícito | Propuesta: tool write → propuesta aprobada por operador → `enqueueExtensionInvocation` con `approvedBy`; añadir `writeApproved` al enqueue y tests de política |
| **Parsing tolerante de tool JSON** (JSON pelado, fences ```json) | `toolProtocol` de main es estricto a propósito; el parser tolerante puede capturar JSON de prosa y ejecutar una tool no deseada | Portar con tests de falsos positivos y límite de longitud; decisión de producto |
| **`harnessOrigin`/`codeUrl` por capacidad** | Requiere columnas nuevas en `extensions` (migración) | Solo si se prioriza trazabilidad de procedencia en la UI |

## 6. Diagnóstico del entorno Convex de Kevin

### Qué usó

- Deployment `next-ox-775`, tenant `AVRIL_STAGING_TENANT`, workspace `ws_staging_01` (según su informe y el closeout de `feat/s01-mcp`).
- Ese deployment sirvió el **esquema de la rama**: `extensionRegistry` con `tenantId/workspaceId` y eventos `tool.call.failed`, hoy eliminados de `convex/serverOrchestration.ts`.

### Por qué su E2E sigue pendiente

1. **Esquema distinto.** Main usa `organizations`, `orchestrationSessions`, `extensions` y `agentExtensionAssignments`; el staging de la rama no tiene ese modelo.
2. **Rutas distintas.** Su front llama `/api/orchestration/swarmy/extensions`; main expone `/api/orchestration/extensions` y exige cookie de wallet + rol de operador en la organización.
3. **Secreto compartido.** Las funciones Convex validan `CONVEX_SERVER_SECRET` contra el valor del **deployment**; el worker debe usar el mismo valor en su entorno.
4. **No hay seed W46 en main.** Las capacidades se registran por organización; no existe `seedDefaultW46Extensions`.

### Procedimiento recomendado (seguro)

1. No reutilizar `next-ox-775` para main sin respaldo: desplegar el esquema de main sobre un deployment que tuvo `extensionRegistry` puede fallar la validación de documentos existentes.
2. **Verificado el 2026-12-10:** el deployment de desarrollo configurado en `.env.local` (`academic-chinchilla-476`) ya tiene el esquema de main, responde `HTTP 200` en `/version` (build `20261209T005018Z`), acepta el `CONVEX_SERVER_SECRET` local y devuelve actividades para el `SWARMY_TENANT_ID` configurado. Es el entorno indicado para el E2E; no hace falta desplegar nada.
3. Si se prefiere un entorno aislado, crear un deployment dedicado y desplegar ahí con `npx convex dev --once` (nunca sobre staging de la rama).
4. `npx convex env set CONVEX_SERVER_SECRET "<secreto>"` en ese deployment y el mismo valor en `.env.local` (en el entorno verificado ya coincide).
5. Crear organización y sesión desde el Dashboard con wallet para que exista `organizationId` (el tenant ya tiene actividades, pero la capacidad se asigna por sesión/agente).
6. Registrar la capacidad (tabla `extensions`, p. ej. endpoint `https://api.you.com/mcp/free` con tools `you-search`) y asignarla al agente desde **Capacidades → Habilitar**.
7. Ajustar `SWARMY_TENANT_ID` / `SWARMY_WORKSPACE_ID` a los valores que usa el Dashboard (`getSwarmyConfig`), y arrancar `npm run harness:worker:once -- --harness=<arnés del agente>`.
8. Verificar el run en **Office → agente → Ejecuciones**: estado, HTTP, latencia, proveedor y clasificación del error.

Validación sin desplegar: `npm run extensions:check` y `npm run harness:check`.

## 7. Verificación ejecutada

| Comando | Resultado |
|---|---|
| `npm run typecheck` | Sin errores |
| `npm run extensions:check` | 32/32 |
| `npm run extensions:runs:view` | 16/16 |
| `npm run harness:check` | 15/15 |
| `npm run mcp:client:check` | 16/16 |
| `npm run swarmy:check` | 66/66 |
| `npm run agents:check` | 58/58 |
| `npm run lint` | Sin errores (solo warnings preexistentes) |
| `npm run build` | Compila y prerenderiza sin errores |
| Deployment verificado | `academic-chinchilla-476` responde `HTTP 200` y acepta el secreto y el tenant configurados |

No ejecutado: `extensions:e2e` y `extensions:ui:check` requieren dev server y datos de sesión reales; el E2E con worker queda para el procedimiento de §6.

## 8. Cómo continúa Kevin desde main

1. Partir de `main` (no de `prueba-s01-final`) en una rama corta por tema.
2. No reabrir la línea S01 de extensiones: el modelo vigente es `extensions` + cola + worker.
3. Siguiente frente natural: §5 (propuesta de escritura) con diseño acordado, y el parsing tolerante con pruebas de falsos positivos.
4. Para Soporte, el arnés ya está integrado (`support_ticket_triage`, `incident_triage`); lo que falta es el E2E en un deployment con el esquema de main.
