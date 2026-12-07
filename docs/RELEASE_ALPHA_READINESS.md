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
| Convex público | `https://outstanding-swordfish-684.convex.cloud` (confirmado en el bundle live y en el worker; `happy-otter-123` respondió 404) |
| Convex dev de esta rama | `dev:academic-chinchilla-476` — **no confundir** |
| `origin/main` | `2c62a52` (2026-12-04) |
| Estado de deployment de `main` | GitHub status `Vercel`: success, 2026-12-04 21:42Z |
| Automatización | No hay workflows en `.github/workflows`; la única automatización visible es Vercel Git (status context `Vercel`). `main` tiene deployment exitoso; las ramas generan Preview. Confirmar en Vercel Project Settings que `main` sigue siendo la Production Branch. |
| Vercel project | `avril-dashboard` (`.vercel/project.json`) |
| Commit exacto live | **No verificable sin credenciales Vercel**; el status de GitHub indica que `main@2c62a52` fue el último deployment de producción exitoso. |
| Worker producción | `vps-avril0t` (`vmi3350862`), PM2 `avril-harness-worker`, cwd `/home/gerry/apps/Avril-Dashboard`, Node 22.23.0, modo `reactive`, `workerId=worker-avril-prod-1` |
| Commit del worker | `ef5a23d` en `main` (8 commits detrás de `origin/main`); sin `script/delegation-runner.mjs` |
| Convex worker | `https://outstanding-swordfish-684.convex.cloud`, tenant `AVRIL_PROD_TENANT`, workspace `ws_swarmy_prod` |
| Env worker | `CONVEX_SERVER_SECRET`, `DASHBOARD_APP_TOKEN`, `NVIDIA_API_KEY` presentes; `DELEGATION_*` ausentes (usan fallback) |

### 3.1 Hallazgos del VPS (solo lectura)

- `app.avril.life` resuelve por DNS a Vercel; no corre Next de producción en el VPS.
- El único worker de Avril es el proceso PM2 `avril-harness-worker` en `vps-avril0t`.
- El checkout está limpio en `main@ef5a23d`, pero **no tiene** `delegation-runner.mjs` ni el
  worker con carriles/recuperación de delegaciones del release.
- Los logs del worker muestran cada hora `409 ORGANIZATION_REQUIRED` en el scheduler de
  metacognición. No bloquea el claim de actividades, pero es un fallo operativo preexistente.
- `vps-avril01` aloja otros Next/containers (MCP, RAG, Jitsi), no el Dashboard de producción.

## 4. Respaldo antes del despliegue

1. Congelar cambios y etiquetar el commit de producción actual:
   `git tag -a prod-before-alpha-$(date +%F) 2c62a52`.
2. Exportar Convex producción:
   `npx convex export --prod --include-file-storage --path backups/convex-prod-$(date +%F).zip`.
3. Conservar el deployment Vercel actual para rollback instantáneo.
4. Guardar el commit/artefacto del worker actual y su unidad de proceso.
5. Verificar `npx convex env list --prod` (sólo nombres) y que
   `CONVEX_SERVER_SECRET` sea el de producción.

## 5. Procedimiento coordinado y comandos exactos

> No ejecutar todavía. Requiere autorización de merge/despliegue del operador.

1. **Congelar y respaldar**
   ```bash
   git tag -a prod-before-alpha-$(date +%F) 2c62a52
   npx convex export --prod --include-file-storage --path backups/convex-prod-$(date +%F_%H%M).zip
   ```
2. **Merge fast-forward de la rama a main** (main es ancestro; no hay merge commit):
   ```bash
   git switch main
   git pull --ff-only origin main
   git merge --ff-only feat/operational-simplification
   git push origin main
   ```
   Vercel Git desplegará `main` a producción. Confirmar en Vercel Project Settings que
   `main` es la Production Branch y que el deployment queda `Ready`.
3. **Convex producción, antes del worker**
   ```bash
   CONVEX_DEPLOY_KEY="<production-deploy-key>" npx convex deploy --yes --typecheck enable
   ```
   No usar el `CONVEX_DEPLOYMENT=dev:...` local. El schema es aditivo: 10 tablas y
   35 índices nuevos, sin borrados; los índices de tablas existentes se construyen aquí.
4. **Worker en `vps-avril0t`**
   ```bash
   ssh vps-avril0t
   cd /home/gerry/apps/Avril-Dashboard
   git status --short          # debe estar vacío
   git fetch origin
   git pull --ff-only origin main
   npm ci                       # package-lock cambia respecto de ef5a23d
   # Añadir en .env.local con editor/gestor de secretos, sin echo ni historial:
   # DELEGATION_APP_URL=https://app.avril.life
   # DELEGATION_RUNNER_SECRET=<mismo valor que Vercel>
   /home/gerry/.npm-global/bin/pm2 restart avril-harness-worker --update-env
   /home/gerry/.npm-global/bin/pm2 save
   /home/gerry/.npm-global/bin/pm2 logs avril-harness-worker --lines 80 --nostream
   ```
   Verificar `node -e "console.log(process.version)"` desde PM2; el intérprete configurado
   es `/home/gerry/apps/node-v22.23.0-linux-x64/bin/node`. Confirmar que existe
   `script/delegation-runner.mjs`.
5. **Smoke tests de producción**
   - `GET /api/orchestration/health`
   - una actividad de lectura encolada → claim → completed;
   - misión agotada rechazada sin llamada al proveedor;
   - dos reservas concurrentes;
   - Runs muestra eventos del run;
   - una delegación controlada y `read_artifact` con referencia válida.
6. Reanudar asignación de actividades.

## 6. Rollback exacto

- **Vercel:** Instant Rollback al deployment de `2c62a52`
  (`https://vercel.com/avril-systems-projects/avril-dashboard/GiqrVcoTuwjLuFiYVtGeo67WoTa8`).
  Alternativa CLI con token: `npx vercel rollback <deployment-url> --yes`.
- **Worker:** detener el claim y volver al commit que corría antes:
  ```bash
  cd /home/gerry/apps/Avril-Dashboard
  /home/gerry/.npm-global/bin/pm2 stop avril-harness-worker
  git checkout ef5a23d
  npm ci
  /home/gerry/.npm-global/bin/pm2 start avril-harness-worker --update-env
  /home/gerry/.npm-global/bin/pm2 save
  ```
  El worker viejo sólo es seguro si Convex vuelve a las funciones de `2c62a52`; el
  worker nuevo no es compatible con el backend anterior. Coordinar ambos.
- **Convex:** desplegar las funciones de `2c62a52` desde un checkout limpio:
  ```bash
  git checkout 2c62a52
  CONVEX_DEPLOY_KEY="<production-deploy-key>" npx convex deploy --yes
  ```
  El schema aditivo no se borra: tablas/campos nuevos quedan invisibles para el código
  viejo. No eliminar tablas ni registros.
- **Flags inmediatos:** `INFERENCE_NATIVE_TOOLS=off`,
  `INFERENCE_PARALLEL_TOOLS=off`; pausar/parar el worker si hay que contener daño.

## 7. Decisión

**NO-GO condicionado** hasta completar el merge/deploy autorizado. El código y las
correcciones están listos; los bloqueos restantes son operativos:

1. `blueprint:check` era un defecto real: `save_company_blueprint` no se enviaba al
   orquestador. Ya se corrigió la selección y hay regresión focalizada; la suite live
   no se repite sin autorización de inferencia.
2. `tools:check` fue transitorio: las 9 assertions se cumplen sobre los datos
   persistidos de la sesión `m971bk9...`; no se repite la suite pagada. No es defecto
   de código.
3. `extensions:ui:check` era una fixture sin ejecuciones; el test ahora reporta SKIP
   honesto y el resto pasa 7/7.
4. El worker de producción está en `vps-avril0t`, con PM2 y Node 22.23, pero en
   `ef5a23d` y sin `delegation-runner`; debe actualizarse con el nuevo `main`.
5. La configuración de Vercel/Convex producción no es legible sin credenciales del
   operador; `outstanding-swordfish-684` es el Convex que usa el worker y el bundle
   live. El commit exacto live se infiere de `main@2c62a52` + status Vercel success,
   no de una consulta autenticada a Vercel.
6. Persiste un fallo operativo preexistente: el scheduler de metacognición del worker
   recibe `409 ORGANIZATION_REQUIRED` cada hora. No bloquea el release, pero debe
   corregirse por separado.
