# Release Alpha — preparación de producción

**Rama:** `feat/operational-simplification`  
**Código candidato (antes de este documento):** `254e245`  
**Base solicitada:** `ed8ba20`  
**Destino:** `app.avril.life`  
**Estado:** **NO-GO condicionado** — correcciones críticas verdes; faltan verificaciones de producción y triage de dos suites live.

> Este documento no autoriza merge, push ni deploy. El despliegue real sigue
> siendo una acción separada del operador.

## 1. Correcciones aplicadas

### 1.1 Misión: fallo de consulta no degrada a presupuesto general

En `app/api/chat/respond/route.ts` se distingue “misión inexistente” de “no se
pudo verificar la misión”. Si falla la consulta de una misión **explícita o de
una continuación** (o hay un mismatch de organización/sesión), el turno responde
502 antes de llamar al proveedor. Las conversaciones y las operaciones
independientes que sólo miran la misión activa conservan su camino.

- Helper de decisión: `missionLookupFailureIsFatal` en `src/lib/missionGuard.ts`.
- Regresión: `Release: un fallo al leer una misión vinculada no cae a presupuesto general`.

### 1.2 Presupuesto de delegación autoritativo

El turno ya no usa `body.delegationBudgetTokens` del cliente. El tope sale del
registro de la delegación en el backend (`delegationBudgetFromRecord`) o del
saldo de la misión. Si no hay fuente verificada, no se inventa un presupuesto.

- Helper: `authoritativeTurnBudget`.
- Regresión: `Release: el presupuesto de delegación del request no es autoritativo`.

### 1.3 Concurrencia de presupuesto de misión

Los turnos de chat ahora **reservan saldo antes de llamar al proveedor**, en la
misma mutación serializada de Convex que usan las actividades:

- `reserveAgentMissionTurnServer` inserta una reserva idempotente en
  `agentMissionUsage` (`status: reserved`, `reservedTokens`, `expiresAt`) y suma
  a `agentMissions.reservedTokens`.
- `recordAgentMissionUsageServer` liquida la reserva y registra consumo real una
  sola vez.
- `releaseAgentMissionTurnServer` libera una reserva no consumida.
- Las reservas vencidas se liberan al reservar el siguiente turno.
- La ruta envuelve la llamada al proveedor en `try/finally`: una salida por error
  libera la reserva.

Regresiones:
- `Release: un presupuesto autorizado pequeño deja espacio a la primera inferencia`.
- Integración dev: dos reservas concurrentes de 6.000 sobre 10.000 → una sola
  concedida; liquidación y liberación verificadas.

### 1.4 Artefactos: normalización antes de `db.get`

`getToolArtifactRefServer` usa `ctx.db.normalizeId('agentToolCalls', ref)` y
rechaza `null` antes de consultar. Un `storageId` de `_storage` ya no se
interpreta como ID de `agentToolCalls`.

- Helper: `resolveArtifactRefId` en `convex/lib/artifactScope.ts`.
- Regresión unitaria + integración dev con un storageId inválido.

### 1.5 Ajuste de regresión presupuesto pequeño

`withAuthorizedTurnBudget` reduce la reserva de síntesis cuando el presupuesto
autorizado es pequeño; antes, un presupuesto de delegación de 8.000 se rechazaba
antes de la primera inferencia porque la reserva de síntesis también era 8.000.

## 2. Evidencia de validación

### 2.1 Checks estáticos

| Check | Resultado |
|---|---|
| `npm run typecheck` | **PASS** (0 errores) |
| `npm run lint` | **PASS** (exit 0; warnings preexistentes) |
| `npm run build` | **PASS** |
| `git diff --check` | PASS |

### 2.2 Suites puras/unitarias

Conjunto de 29 scripts `node --test` (flow, GenUI, orquestación, harness, tools,
web-fetch, Data, MCP, delegación, turn-closing, presupuesto, adapters, hardening
y consolidación operativa):

**294/294 PASS.**

### 2.3 Integración local/Convex dev (sin inferencia de pago)

| Suite | Resultado |
|---|---|
| `org:check` | 13/13 PASS |
| `start:scratch:check` | 7/7 PASS |
| `native:team:check` | 13/13 PASS |
| `tasks:check` | 10/10 PASS |
| `data:check` | 25/25 PASS |
| `contracts:check` | 8/8 PASS |
| `worker:reactive:check` | PASS |
| `delegation:integrity:check` | 9/9 PASS |
| `chat:isolation:check` | 8/8 PASS |
| `release-alpha-integration-check.mjs` | 6/6 PASS |
| `chat:ui:check` | 17/17 PASS |
| `genui:ui:check` | 10/10 PASS |
| `genui:copy:ui:check` | PASS |
| `data:ui:check` | PASS |
| `release-alpha-ui-check.mjs` | 6/6 PASS (incluye pantalla estrecha) |

Capturas: `.harness-runs/release-alpha-office.png`, `release-alpha-team.png`,
`release-alpha-runs.png`, `release-alpha-narrow.png`.

### 2.4 Suites live no ejecutadas por restricción de inferencia

No se ejecutaron (o no se repitieron) las suites que llaman modelos reales:
`chat:mission:check`, `chat:team:check`, `chat:continuity:check`,
`data:chat:check`, `office:intention:check`, `delegation:live:check`,
`orchestrator:delegation:check`, `c4:marketing:smoke`, `s4:certify`,
`harness:regression:live`, `memory:check`, `exa:mcp:check`.

### 2.5 Consumo accidental de inferencia

Durante la clasificación de suites se ejecutaron tres scripts que hacen llamadas
reales a Venice (no autorizadas explícitamente para gasto):

| Script | Llamadas | Tokens | Costo registrado |
|---|---:|---:|---:|
| `comms:check` | 7 | 56.916 | USD 0 |
| `tools:check` | 15 | 112.680 | USD 0 |
| `blueprint:check` | 1 | 7.848 | USD 0 |

Proveedor: Venice, modelo DeepSeek V4.1 Flash. El ledger registra costo USD 0
(probablemente pricing no configurado); no se repitieron.

### 2.6 Fallos abiertos de suites live

| Suite | Resultado | Nota |
|---|---|---|
| `tools:check` | 8/9 | Un fallo no diagnosticado; no se repitió por consumo de inferencia. |
| `blueprint:check` | 14/15 | “El orquestador guarda directamente su investigación — toolCalls=[]”; depende de selección de tools/modelo. |
| `extensions:ui:check` | 7/8 | Falla el caso “Ejecuciones reales” porque la fixture exige una ejecución previa; no es un fallo de la UI. |

Estos fallos impiden declarar **GO** sin triage. No se relajaron tests para
ocultarlos.

## 3. Producción observada (sin secretos)

| Elemento | Evidencia |
|---|---|
| Dominio | `https://app.avril.life` responde 200, servido por Vercel |
| Build live | `buildId` `lmbVVYDeE3Qyb7bSNGt09` |
| Convex público | `https://happy-otter-123.convex.cloud` (extraído del bundle público) |
| Convex dev de esta rama | `dev:academic-chinchilla-476` — **no confundir** |
| `origin/main` | `2c62a52` (2026-12-04) |
| Estado de deployment de `main` | GitHub status `Vercel`: success, 2026-12-04 21:42Z |
| Automatización | No hay workflows en `.github/workflows`; la única automatización visible es Vercel Git (status context `Vercel`). `main` tiene deployment exitoso; las ramas generan Preview. Confirmar en Vercel Project Settings que `main` sigue siendo la Production Branch. |
| Vercel project | `avril-dashboard` (`.vercel/project.json`) |
| Commit exacto live | **No verificable sin credenciales Vercel**; el status de GitHub indica que `main@2c62a52` fue el último deployment de producción exitoso. |
| Worker producción | **No identificado en el repo**; requiere confirmación del operador. |

## 4. Respaldo antes del despliegue

1. Congelar cambios y etiquetar el commit de producción actual:
   `git tag -a prod-before-alpha-$(date +%F) 2c62a52`.
2. Exportar Convex producción:
   `npx convex export --prod --include-file-storage --path backups/convex-prod-$(date +%F).zip`.
3. Conservar el deployment Vercel actual para rollback instantáneo.
4. Guardar el commit/artefacto del worker actual y su unidad de proceso.
5. Verificar `npx convex env list --prod` (sólo nombres) y que
   `CONVEX_SERVER_SECRET` sea el de producción.

## 5. Procedimiento coordinado

1. Pausar asignación de actividades nuevas y drenar el worker.
2. Desplegar **Convex primero**:
   `npx convex deploy --yes --typecheck enable`.
   El schema es aditivo: 10 tablas y 35 índices nuevos respecto de `main`, sin
   borrados. Los índices sobre tablas existentes se construyen en el deploy.
3. Desplegar **Next** desde `main` (Vercel Git) o promoción manual del build
   candidato. Verificar `NEXT_PUBLIC_CONVEX_URL` de producción.
4. Desplegar **worker + `script/delegation-runner.mjs`** con el mismo commit.
   Variables nuevas: `DELEGATION_APP_URL`, `DELEGATION_RUNNER_SECRET`
   (recomendado), `DELEGATION_STALE_MS`; flags `INFERENCE_NATIVE_TOOLS`,
   `INFERENCE_PARALLEL_TOOLS`.
5. Smoke tests: health, claim, actividad simple, misión agotada, reserva
   concurrente, runs/eventos, delegación controlada, lectura de artefacto.
6. Reanudar asignación.

## 6. Rollback

- **Vercel:** Instant Rollback al deployment anterior de producción.
- **Convex:** el schema nuevo es aditivo; las tablas/campos no se eliminan. Para
  revertir funciones, desplegar el commit anterior y dejar datos nuevos
  huérfanos/invisibles para el código viejo. No borrar tablas ni registros.
- **Worker:** el worker nuevo no es compatible con el backend anterior (claim con
  `executionHarnessType` y funciones nuevas). Si se revierte Convex, revertir el
  worker en la misma ventana y detener el claim durante la transición.
- **Flags inmediatos:** `INFERENCE_NATIVE_TOOLS=off`,
  `INFERENCE_PARALLEL_TOOLS=off`; pausar el worker si hay que contener daño.

## 7. Decisión

**NO-GO condicionado.** Las correcciones críticas de misión, presupuesto,
concurrencia y artefactos están implementadas y verificadas; typecheck, build y
294 tests puros pasan. Antes de GO se requiere:

1. Triage y corrección/aceptación de los fallos `tools:check` y
   `blueprint:check` (sin repetir inferencia de pago hasta autorización).
2. Confirmar commit exacto de producción y configuración Convex/Vercel/worker
   con credenciales del operador.
3. Definir el host/gestor del worker y validar el runner de delegaciones allí.
4. Autorizar explícitamente cualquier suite live que consuma inferencia.
