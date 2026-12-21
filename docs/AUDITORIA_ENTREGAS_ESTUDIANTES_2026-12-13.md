# Auditoría de entregas finales de estudiantes — Avril-Dashboard

**Fecha:** 2026-12-13
**Alcance:** auditoría de solo lectura sobre `origin/main` y las ramas de entrega de Kevin, Alejandro, Valeria e Iván.
**Regla:** no se hicieron merges, cherry-picks, despliegues, cambios de código ni cambios en Convex. Este documento es el único artefacto producido.
**Base canónica:** `origin/main` @ `92cc051` (2026-12-10).

> **Nota de verificación:** este informe se basa en topología de git, diffs, lectura estática de código y `git merge-tree` (dry-run de conflicto). **No se ejecutaron suites de prueba ni builds.** Todo resultado `PASS` citado es **auto-reportado por cada estudiante** y se marca como tal. Lo que sí está verificado aquí es el estado de los archivos, los contratos y los conflictos.

---

## 1. Resumen ejecutivo

1. **Las ramas de "entrega" ya casi no contienen código nuevo.** El código de S01 de Kevin, Alejandro y Valeria fue reimplementado en `main` entre el 30-nov y el 10-dic. Lo que queda en las ramas son **documentos**, más **dos excepciones reales de código**: el OAuth de DigitalOcean de Valeria (`feat/digitalocean-oauth`, PR #14) y el servidor MCP de Venice de Iván (`mcp/venice`, PR #12).
2. **El mayor riesgo no es el conflicto de merge, es el retroceso.** `origin/feat/s01-mcp` trae `src/lib/mcpClient.ts` en su versión previa al endurecimiento de `main` (`74f9fa2`): si se mergea tal cual, **pierde** `mcpSecurity` (anti-SSRF con DNS pinneado), `sanitizeText`, cabeceras de auth y las pruebas de redirección. Conflicto real detectado en `src/lib/mcpClient.ts` y `script/mcp-client-tests.mjs`.
3. **Hay duplicación documental.** `docs/SOPORTE_HARNESS_DASHBOARD.md` de Kevin reescribe el mismo contenido y las mismas secciones que `docs/SOPORTE_HARNESS_VALIDATION.md`, que ya está en `main` (versión abreviada de 84 líneas). Solo su §10 (E2E en `dev:resilient-bat-513`) es nuevo. Además, `docs/Specs/AVRIL-SWARMY-S01.md` es el **mismo blob** (`1fd5c44`) en cuatro ramas y no existe en `main`.
4. **Dos conflictos arquitectónicos de fondo**, ninguno trivial:
   - Valeria guarda **tokens OAuth cifrados en Convex** (`digitalOceanOAuthTokens`), claveados por `owner` (wallet) y **sin `organizationId`**, mientras `main` modela capacidades y credenciales por organización con `credentialRef` = nombre de variable de entorno. Requiere decisión explícita del ingeniero.
   - Iván entrega un MCP **stdio** (`node mcp/venice/server.mjs`), pero el modelo de extensiones de `main` solo ejecuta **MCP HTTP(S)** con validación SSRF. Un servidor stdio no se puede registrar como extensión sin un adaptador nuevo. Además su modo por defecto es **mock silencioso** si falta `VENICE_API_KEY`, lo que viola la regla de `main` de "no simular resultados".
5. **Hallazgo colateral en `main`:** `script/harness-worker.mjs` incrementa `stats.completed` en `finish()` **sin importar el estado** (línea ~501). Por eso el resumen del worker reporta `blocked: 0, completed: 1` cuando una actividad quedó `blocked`. Es exactamente la anomalía que Kevin documentó en su §10. Bug real de reporte, no de ejecución.
6. **Los merges de documentación son limpios hoy:** Kevin, Alejandro e Iván pasan `merge-tree` sin conflictos. Valeria tiene conflictos en ambos branches (PR #14 figura `CONFLICTING`).

---

## 2. Método

```
git fetch origin --prune --tags
git fetch <fork> --prune            # Kevin, Alejandro, Iván
git merge-base / rev-list --left-right --count
git diff origin/main...<rama>       # diff contra merge-base (delta real)
git merge-tree --write-tree --name-only origin/main <rama>   # dry-run de conflicto
git ls-remote <fork>                # ¿entregas posteriores?
```

Diferenciar `A..B` de `A...B` fue determinante: varias ramas están **172 commits por detrás** de `main`, y un `git diff main..rama` muestra falsos "borrados" de Research, Monid y Harness. El delta real de esas ramas es pequeño.

---

## 3. Inventario de entregas

| Estudiante | Rama | Remoto | HEAD | Fecha | PR | Ahead / behind `main` | merge-tree |
|---|---|---|---|---|---|---|---|
| **Kevin** | `kevin-e2e-main` | fork `Kevin-vk1614` | `a01a725` | 2026-12-11 | — (sin PR) | 2 / 0 | **limpio** |
| Kevin | `prueba-s01-final` | fork | `3ac1af4` | 2026-12-09 | — | 28 / 2 | (histórico) |
| Kevin | `feat/s01-dashboard` | fork + origin | `3c80030` | 2026-12-01 | #8 | 5 / 172 | (histórico) |
| **Alejandro** | `feat/prospeccion-router-hermes` | fork `alevarlaz65-afk` | `f33967a` | 2026-12-09 | **#13** → main | 4 / 22 | **limpio** |
| Alejandro | `patch-1` / `patch-2` | fork | `af6acac` / `f2f653e` | 2026-12-09 | — | 1 / 2 | (duplicado) |
| Alejandro | `feat/swarmy-s01` | fork + origin | `08c6769` | 2026-12-02 | #10 | 14 / 172 | (histórico) |
| Alejandro | `feat/s01-backend` | fork + origin | `1588b73` | 2026-11-30 | #7 | 4 / 172 | (histórico) |
| **Valeria** | `feat/s01-mcp` | `origin` (Avril-Systems) | `6478a03` | 2026-12-11 | **#6** → feat/swarmy-s01 | 13 / 172 | **2 conflictos** |
| **Valeria** | `feat/digitalocean-oauth` | `origin` | `4ca89e9` | 2026-12-12 | **#14** → main | 3 / 2 | **1 conflicto** |
| **Iván** | `feat/s01-marketing-venice` | fork `ivancontreras-m` | `560f2bd` | 2026-12-10 | **#12** → feat/swarmy-s01 | 7 / 172 | **limpio** |
| Iván | `feat/s01-tools` | fork + origin | `cb9285a` | 2026-12-01 | #9 | 2 / 172 | (histórico) |

**¿Hay entregas posteriores?** Sí, y ya están todas capturadas:

- `origin` incorporó dos refs nuevas desde el último fetch: `feat/digitalocean-oauth` (nueva) y `feat/s01-mcp` avanzó `5410dcf..6478a03`.
- Kevin pasó de `prueba-s01-final` (`3ac1af4`, 09-dic) a `kevin-e2e-main` (`a01a725`, 11-dic) — **2 commits, solo documentación**.
- Iván avanzó a `560f2bd` (10-dic) con `venice_estimate_cost` y evidencia de cierre.
- Alejandro no tiene nada posterior al 09-dic.
- Valeria tiene la entrega más reciente del repositorio: `feat/digitalocean-oauth` (12-dic, 15:31 −06).

**PRs abiertos relevantes:** #6, #7, #8, #9, #10, #12, #13, #14. Cerrados/mergeados: #1, #2, #3, #4, #5, #11. Ninguno de los PRs de estudiantes fue mergeado a `main`; la integración previa se hizo por reimplementación.

---

## 4. Línea base: arquitectura canónica de `main`

Antes de juzgar compatibilidad, esto es lo que `main` ya tiene y **no** se debe duplicar:

| Área | Implementación canónica | Contrato que impone |
|---|---|---|
| **Actividades** | `convex/lib/harnessActivities.ts` | 5 arneses (`support`, `b2b`, `prospecting`, `marketing`, `research`), 14 activity keys + 2 de sistema (`extension_invoke`, `agent_delegate_turn`). Una actividad solo existe si tiene adaptador real. |
| **Cola / worker** | `harnessActivities` (Convex) + `script/harness-worker.mjs` | Claim atómico con lease, `READ_ONLY_ACTIVITY_KEYS` para recuperación, `blocked` para revisión humana. |
| **Ejecución** | `script/harness-activity-adapters.mjs` | Registro único `ACTIVITY_ADAPTERS`; incluye `runExtensionInvocation`. |
| **Extensiones** | `convex/extensions.ts`, `convex/lib/extensionPolicy.ts` | Registrar → asignar a `(sessionId, agentKey)` → `authorize` (decide) → `enqueue` en `harnessActivities` → worker → `resolve`. Escrituras requieren aprobación humana. |
| **Credenciales** | `credentialRef` = **nombre** de variable de entorno | *"Configuración no secreta: jamás credenciales"*. No hay tokens en Convex. |
| **MCP** | `src/lib/mcpClient.ts` + `src/lib/mcpSecurity.ts` | Solo HTTP(S); SSRF con DNS + IP pinneada; sin cookies; redirecciones rechazadas; `sanitizeText` para redacción. Endurecido en `74f9fa2`. |
| **Misiones / presupuesto** | `convex/agentMissions.ts` + `agentMissionUsage` | `discover_prospects` reserva tokens contra misión activa y liquida. |
| **Agentes externos** | `app/api/orchestration/agents/{connect,disconnect,available}`, `src/lib/enterpriseConnector.ts` | Gateado por `ENTERPRISE_CONNECTOR_URL` y `ENTERPRISE_CONNECTOR_TOKEN`; rama `feat/agent-connect-enterprise` **ya es ancestro de `main`**. |
| **Documentación de autoría** | `docs/TEAM_CONTRIBUTIONS.md`, `docs/SOPORTE_HARNESS_VALIDATION.md`, `harness/original/` | Trazabilidad consolidada al 10-dic. |

---

## 5. Auditoría por estudiante

### 5.1 Kevin — Soporte y conexión de agentes

**Entrega real:** `docs/SOPORTE_HARNESS_DASHBOARD.md` (206 líneas), 2 commits: `1f2912f`, `a01a725`.
**Código:** ninguno. `main` ya no contiene su stack (`AgentNodeDetail`, `swarmyExtensions.ts`, rutas `/swarmy/extensions`, `AgentExtensionsView`).

**Ya integrado en `main`:**
- Arnés de Soporte vendorizado en `harness/original/support/` y adaptadores `support_ticket_triage` / `incident_triage`.
- Documento consolidado `docs/SOPORTE_HARNESS_VALIDATION.md` (84 líneas), revalidado 2026-12-10 @ `8849d22`.
- Rutas de conexión de agentes y `src/lib/enterpriseConnector.ts`.

**Nuevo / funcional:**
- §10: revalidación E2E en `dev:resilient-bat-513` con cuatro runs (`act_mxi9dlfc_ve4r4r`, `act_mxi9ilqw_zcfwq4`, `act_mxi9jaui_45xwqv`, `act_mxi9koxp_q8wjej`).
- Observación de la anomalía `blocked: 0, completed: 1` del resumen del worker → **confirmada estáticamente** en `script/harness-worker.mjs`: `finish()` hace `stats.completed += 1` sin mirar `status`.
- Confirmación de que conectar/desconectar sigue **BLOQUEADO** sin conector Enterprise.

**Obsoleto / duplicado / incompatible:**
- §1–§9 duplican `docs/SOPORTE_HARNESS_VALIDATION.md` (mismo contenido, otra redacción). Mergear ambos deja dos fuentes de verdad.
- Metadatos incorrectos: la cabecera dice *"Rama: `prueba-s01-final` · Commit `6277736`"* aunque el documento vive en `kevin-e2e-main` @ `a01a725`.
- El resto de sus ramas (`prueba-s01-final`, `feat/s01-dashboard`) es el stack S01 descartado; no debe recuperarse.

| Acción | Elemento | Archivo / commit | Condición |
|---|---|---|---|
| **Conservar** | Evidencia E2E dev + IDs de run | `docs/SOPORTE_HARNESS_DASHBOARD.md` §10 (`a01a725`) | Fusionar como sección del doc existente, no como doc nuevo. |
| **Conservar** | Detalle de contrato (§2), límites (§8) y matriz de pruebas (§6) | mismo doc | Útil: es más rico que la versión de `main`; sirve para **ampliar** la consolidada. |
| **Adaptar** | Documento único de Soporte | `docs/SOPORTE_HARNESS_VALIDATION.md` (main) ← §10 + §2 | Una sola fuente de verdad; corregir cabecera de rama/commit. |
| **Descartar** | Segundo documento paralelo | `docs/SOPORTE_HARNESS_DASHBOARD.md` como archivo nuevo | Duplica; genera deriva. |
| **Descartar** | Stack S01 | `src/components/office/AgentNodeDetail.tsx` (`8fb87e9`), `src/lib/swarmyExtensions.ts` y rutas `/swarmy/extensions` (`b694e3e`, de Alejandro, mergeado en su rama) | Ya sustituido por `convex/extensions.ts` y el panel actual. |
| **Validar** | Bug de conteo del worker | `script/harness-worker.mjs` `finish()` | Arreglar o abrir ticket; afecta reportes de operación, no la ejecución. |
| **Validar** | Conectar/desconectar | `app/api/orchestration/agents/connect` + `enterpriseConnector.ts` | Requiere `ENTERPRISE_CONNECTOR_URL`/`_TOKEN` de un conector de staging autorizado. Sigue **BLOQUEADO**. |

---

### 5.2 Alejandro — Prospección, Agent Router y Hermes

**Entrega real:** 2 archivos, 4 commits (`1a4ce84`, `c84cc00`, `8832c3d`, `f33967a`):
- `docs/PROSPECTING_AND_HERMES_INTEGRATION.md` (20 líneas, nuevo)
- `harness/original/prospecting/README.md` (reescritura: 164+/70−)

**Ya integrado en `main`:** todo el código que su documento describe.
- `script/harness-prospects-adapter.mjs` (`discover_prospects`): canonicalización, anti-SSRF, evidencia textual, reserva de misión, dedup contra `dataRecords`.
- `router/agent-router.mjs`, `script/attach-external-seat.mjs`, `src/lib/agentRouter.ts`, `mcp/avril-mcp.mjs`, `app/api/chat/respond/route.ts` con atribución `meta.sources = ["Agent Router · <seatRef>"]`.
- Arnés original vendorizado (`harness/original/prospecting/`, `SOURCE.md`).

**Verificación de exactitud:** contrasté las afirmaciones contra `main` y **son correctas**: los inputs (`objective`, `icp`, `entityType`, `maxCandidates`, `collectionKey`) coinciden con `src/lib/harnessInput.ts`; la persistencia en Avril Data, la reserva contra `agentMissions` y la validación de evidencia existen en `harness-prospects-adapter.mjs`. Es documentación válida de la arquitectura actual.

**Obsoleto / duplicado / incompatible:**
- El README afirma *"Commit del código probado: `08c6769`"*. Ese código **no es** el que corre `main` (fue reimplementado). Reanclar a `92cc051`.
- `patch-1` (`af6acac`) y `patch-2` (`f2f653e`) son **el mismo cambio de README** que ya está en la rama principal de entrega → duplicados puros.
- Reemplaza el README vendorizado del arnés. `main` no lo tocó desde `cf6d06c`, así que el merge es limpio, pero se pierde la documentación original del prototipo y se rompe la convención `harness/original/<arnés>/{README,SOURCE}.md`.
- `feat/swarmy-s01` (`08c6769`) y `feat/s01-backend` (`1588b73`) contienen el stack S01 descartado: `swarmyExtensions.ts` (734 líneas), `sharedMcpExecutor.ts`, `sharedMcpToolExecutor.ts`, rutas `/swarmy/extensions`, `convex/serverOrchestration.ts` +434. **No recuperar.**

| Acción | Elemento | Archivo / commit | Condición |
|---|---|---|---|
| **Conservar** | Contrato de prospección (3 actividades, inputs, salidas, prerrequisitos) | `harness/original/prospecting/README.md` (`c84cc00`, `8832c3d`, `f33967a`) | Contenido correcto y útil. |
| **Conservar** | Guía de integración Router/Hermes/Avril MCP | `docs/PROSPECTING_AND_HERMES_INTEGRATION.md` (`1a4ce84`) | Corta; puede absorberse en el doc anterior o ampliarse. |
| **Adaptar** | Ubicación del contrato | mover a `harness/original/prospecting/DASHBOARD.md` o `docs/` | Preservar el README original del prototipo. |
| **Adaptar** | Reanclaje de commit y evidencia | cabecera del README | Cambiar `08c6769` → `92cc051`; marcar la evidencia `shocking-emu-43` como histórica. |
| **Descartar** | `patch-1`, `patch-2` | `af6acac`, `f2f653e` | Duplicados del mismo README. |
| **Descartar** | Stack S01 backend/dashboard | `swarmyExtensions.ts`, `sharedMcp*`, rutas `/swarmy/extensions`, `b694e3e`, `1588b73`, `08c6769` | Sustituido por `convex/extensions.ts` + `runExtensionInvocation`. |
| **Validar** | Turno conversacional contra Hermes remoto | — | Su propia prueba #8 está **BLOQUEADA** por falta de host remoto. |

---

### 5.3 Valeria — B2B, Action Gateway, OAuth y MCP

Tiene **dos entregas distintas** con perfiles de riesgo muy diferentes.

#### (a) `feat/s01-mcp` — PR #6, 13 commits, 172 detrás de `main`

**Qué es hoy:** casi todo documentación (8 docs, 731 líneas) + el stack MCP de S01 (`mcpClient.ts`, `sharedMcpExecutor.ts`, `sharedMcpToolExecutor.ts`) y 5 suites de pruebas.

**Ya integrado en `main`:** su `mcpClient.ts` fue incorporado en `8cdc839` (*"incorporar cliente MCP de Valeria (P1)"*) y luego **endurecido** en `74f9fa2`. Su arnés B2B está vendorizado y corre como `b2b_intake_original`.

**Obsoleto / incompatible:**
- `src/lib/mcpClient.ts` en la rama es blob `7b3a0e3` (394 líneas). En `main` es `5a4c668` (467 líneas, con `mcpSecurity`, `sanitizeText`, `authHeaders` y transporte sustituible). **Mergearlo es una regresión de seguridad.** Conflicto `add/add` confirmado.
- `script/mcp-client-tests.mjs`: 274 líneas en la rama vs 278 en `main`; la versión de `main` añade pruebas de redirección 302, clasificación JSON-RPC y saneamiento de URLs. Conflicto `add/add`.
- `src/lib/sharedMcpExecutor.ts`, `src/lib/sharedMcpToolExecutor.ts`, `script/shared-mcp-*-tests.mjs`, `script/s01-youcom-agent-cycle-tests.mjs`, `src/types/server-only.d.ts`: **descartados explícitamente** por `docs/TEAM_CONTRIBUTIONS.md`. La suite `s01-youcom-agent-cycle-tests.mjs` (531 líneas) importa `sharedMcpToolExecutor.ts`, así que ni siquiera ejecuta sin resucitar código muerto.
- **Integridad documental:** `docs/S01-EXTENSIONS-CLOSEOUT.md` y `docs/B2B_ACTION_GATEWAY_CLOSEOUT.md` documentan `GET/POST /api/orchestration/swarmy/extensions[/invoke]`. Esas rutas **no existen** ni en la rama ni en `main` (solo existieron en `b694e3e`, rama de Alejandro). La evidencia "PASS real" de Extensions no es reproducible desde este branch.
- `docs/TRELLO_ACTION_GATEWAY_READ_ONLY.md` describe `src/lib/trelloReadTools.ts`, que **no existe** en la rama (la propia doc admite que quedó "sin commit").
- `docs/S01-EXTENSIONS-CLOSEOUT.md` tiene **25 líneas con mojibake** (`Ã³`, `â€”`) por doble codificación UTF-8.
- `README.md`: el parche está construido sobre el README viejo; `main` evolucionó. Se aplica como adición (24+/1−), pero conviene reaplicarlo sobre el README actual.
- `docs/Specs/AVRIL-SWARMY-S01.md` (29 líneas) es idéntico en 4 ramas; describe la coordinación de S01 y ya está superado.

| Acción | Elemento | Archivo / commit | Condición |
|---|---|---|---|
| **Conservar** | Matriz B2B / Action Gateway y contrato de 7 puntos | `docs/B2B_ACTION_GATEWAY_CLOSEOUT.md`, `docs/B2B_ACTION_GATEWAY_CONTRACT.md` (`44588c3`…`78694e9`) | Contenido honesto y útil; corregir rutas. |
| **Conservar** | Runbook de staging DigitalOcean | `docs/DIGITALOCEAN_ACTION_GATEWAY_STAGING_RUNBOOK.md` | Operativo; sin secretos. |
| **Conservar** | Handoff MCP (contexto histórico) | `docs/Specs/AVRIL-SWARMY-S01-MCP-HANDOFF.md` (`74d1dac`) | Útil como histórico; marcar como superado. |
| **Adaptar** | Rutas de Extensions en la documentación | `S01-EXTENSIONS-CLOSEOUT.md`, `B2B_ACTION_GATEWAY_CLOSEOUT.md` | `/swarmy/extensions` → `/api/orchestration/extensions/*`; revalidar la evidencia. |
| **Adaptar** | Codificación | `docs/S01-EXTENSIONS-CLOSEOUT.md` | Reescribir en UTF-8 (25 líneas). |
| **Adaptar** | Trello | `docs/TRELLO_ACTION_GATEWAY_READ_ONLY.md` | Marcarlo como **diseño sin código**; no presentarlo como capacidad. |
| **Descartar** | Cliente MCP y sus pruebas | `src/lib/mcpClient.ts`, `script/mcp-client-tests.mjs`, `script/mcp-client-check.mjs` | `main` ya tiene versión superior (`74f9fa2`). |
| **Descartar** | Ejecutores compartidos y sus suites | `sharedMcpExecutor.ts`, `sharedMcpToolExecutor.ts`, `shared-mcp-*-tests.mjs`, `s01-youcom-agent-cycle-tests.mjs`, `server-only.d.ts` | Descartados por `TEAM_CONTRIBUTIONS.md`. |
| **Descartar** | Spec S01 duplicada | `docs/Specs/AVRIL-SWARMY-S01.md` | Idéntica en 4 ramas; si se conserva, una sola vez y como histórico. |
| **Validar** | Claim "PASS real" de Extensions | closeout docs | Repetir contra `/api/orchestration/extensions` de `main`. |

#### (b) `feat/digitalocean-oauth` — PR #14, 3 commits, **única entrega con código nuevo relevante**

**Qué trae:** OAuth Authorization Code + PKCE, cifrado AES-256-GCM, leases de refresh atómicos, rutas server-side, integración propuesta con Extensions y 5 suites locales (~1 640 líneas de código no-test + ~1 300 de tests).

**Calidad observada (positiva):**
- `start` valida same-origin, `guardRequest`, sesión de wallet; `owner` derivado de `readSession`, nunca del navegador.
- `state` cifrado en cookie HttpOnly/Secure/SameSite=Lax, hash en Convex, consumo atómico de un solo uso.
- `Cache-Control: no-store` y `Referrer-Policy: no-referrer` en respuestas sensibles.
- Cifrado `aes-256-gcm` con IV aleatorio de 12 bytes y clave dedicada (`SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY`), sin reutilizar `DASHBOARD_SESSION_SECRET`.
- `status` solo devuelve `{ connected: boolean }`. No hay tokens en respuestas ni logs.
- El documento de revisión **declara sus propios bloqueos** y no eleva nada a PASS sin evidencia.

**Conflictos arquitectónicos (los más serios del lote):**
1. **Modelo de propiedad:** `digitalOceanOAuthTokens.owner` es la wallet; **no hay `organizationId` ni concesión propietario→organización**. `main` aísla por organización/sesión/agente. La propia autora lo marca como decisión pendiente.
2. **Credenciales en Convex:** guardar ciphertext en `convex/` contradice el principio vigente ("jamás credenciales"; `credentialRef` = nombre de env var). Es defendible para OAuth por usuario, pero **exige aprobación explícita**.
3. **Cambio de contrato del resolver:** `resolveExtensionInvocationServer` pasa a exigir `tenantId`, `activityId` y `actorAddress` (hoy no los recibe). Solo hay 2 llamadores (`script/harness-activity-adapters.mjs` y `src/lib/swarmyServer.ts`) y ambos están actualizados, pero **Convex y worker deben desplegarse juntos**: si el worker viejo llama al resolver nuevo, falla.
4. **Regla especial en la política genérica:** `DIGITALOCEAN_ACTION_GATEWAY_ENDPOINT` y `DIGITALOCEAN_READ_ONLY_TOOLS` quedan hardcodeados en `convex/lib/extensionPolicy.ts`, revirtiendo de facto el modelo P2 ("cualquier MCP HTTPS, tools aprobadas por admin"). El mismo control ya existe vía `tools` + `allowedTools` de la asignación.
5. **Endpoint con UUID incrustado en código** (`https://actions.do-ai.run/mcp/endpoint/00a14fb0-…`), repetido en schema, política, runtime y adapter.
6. **Bug de UI:** `app/(app)/agents/swarmy/page.tsx` introduce cadenas con `?` en lugar de acentos: `'Se elimin? la conexi?n local…'`, `'Desconectar en Swarmy'`/`'Desconectando?'`. Es texto visible al usuario.
7. **Conflicto de merge** en `script/harness-worker.mjs` (por `fd095b8` en `main`).
8. **Retención de states:** no hay limpieza de `digitalOceanOAuthStates` expirados (documentado como bloqueo).

| Acción | Elemento | Archivo / commit | Condición |
|---|---|---|---|
| **Conservar** | Núcleo OAuth (PKCE, state, cifrado, leases) | `src/lib/digitalOceanOAuth.ts`, `src/lib/digitalOceanOAuthStoreCore.ts`, `convex/digitalOceanOAuth.ts`, `convex/lib/digitalOceanOAuthLease.ts` (`8aaecc9`) | Base sólida; aislar tras flag. |
| **Conservar** | Rutas `start` / `callback` / `status` / `disconnect` | `app/api/auth/digitalocean/*` (`8aaecc9`, `ca9ba9b`) | Revisadas: sin exposición de tokens. |
| **Conservar** | Suites OAuth y de rutas | `script/digitalocean-oauth-tests.mjs` (560), `digitalocean-oauth-route-tests.mjs` (323) | Auto-reportadas 23 PASS; no ejecutadas aquí. |
| **Adaptar** | Esquema Convex | `convex/schema.ts` (+2 tablas) | Añadir `organizationId` + concesión, o justificar el modelo personal por escrito. |
| **Adaptar** | Política de extensiones | `convex/lib/extensionPolicy.ts` (+27) | Quitar el caso especial; expresarlo como `tools`/`allowedTools`. Config del endpoint fuera del código. |
| **Adaptar** | Contrato del resolver | `convex/extensions.ts`, `src/lib/swarmyServer.ts`, `script/harness-activity-adapters.mjs` | Hacer los 3 campos **opcionales** durante la transición (compatibilidad worker↔Convex). |
| **Adaptar** | Ruta de descubrimiento | `app/api/orchestration/extensions/discover/route.ts` | Conservar `guardRequest`, pero restaurar `message` en errores para no romper consumidores. |
| **Adaptar** | UI Swarmy | `app/(app)/agents/swarmy/page.tsx` | Corregir `?` → acentos; ocultar "Conectar" si ya está conectado. |
| **Adaptar** | Persistencia del worker | `script/harness-worker.mjs` | Rebase sobre `92cc051`; resolver el conflicto preservando el conteo correcto. |
| **Descartar / decidir** | Tokens cifrados en Convex | `digitalOceanOAuthTokens` | **Decisión del ingeniero.** Alternativa: store server-side fuera de Convex. |
| **Validar** | Consentimiento real y llamada Firecrawl | — | **BLOQUEADO**: sin cliente/redirect/staging. |
| **Validar** | Codegen y deploy Convex | — | **BLOQUEADO**: `No CONVEX_DEPLOYMENT set`. |
| **Validar** | Revocación remota | `disconnect` | Solo borra local; `remoteGrantRevoked: false` es correcto y honesto. |
| **Validar** | Limpieza de states expirados | `digitalOceanOAuthStates` | Diseño existe; no implementado. |

---

### 5.4 Iván — Marketing y Venice AI MCP

**Entrega real:** 7 commits, 2 bloques:
- **Marketing (documentación + fixture):** `docs/QA-MARKETING-VENICE-S01.md`, `harness/original/marketing/README.md` (90+/73−), `harness/original/marketing/briefing_swarmy_s01.json`, `docs/Specs/AVRIL-SWARMY-S01.md`.
- **Venice MCP (código):** `mcp/venice/server.mjs` (622 líneas), `mcp/venice/README.md`, `script/venice-mcp-check.mjs` (133 líneas).

**Ya integrado en `main`:** el arnés de marketing está vendorizado (`harness/original/marketing/`) y corre como `marketing_campaign` (`runOriginalMarketing`) y `site_audit` (`runMarketing`). También existe integración Venice **de inferencia de texto** (`convex/lib/venice.ts`, `src/lib/veniceModel.ts`, `VENICE_INFERENCE_KEY`).

**Nuevo / funcional:**
- Contrato de integración de marketing en el README (inputs `briefing`/`modelo`, `site_audit`, pipeline, límites) — **exacto** respecto a `harnessInput.ts` y los adaptadores actuales.
- Fixture reproducible `briefing_swarmy_s01.json` (1 pieza, sin datos sensibles).
- Servidor MCP con 5 herramientas: `venice_list_models`, `venice_estimate_cost`, `venice_generate_image`, `venice_queue_video`, `venice_retrieve_video`. Solo hace `fetch` a la API de Venice; no escribe archivos, no ejecuta procesos, no loguea cabeceras.

**Incompatibilidades:**
1. **Transporte stdio vs extensiones HTTP.** El modelo de `main` solo ejecuta MCP por HTTP(S) con `mcpSecurity` (SSRF, DNS pinneado). Un servidor stdio no se puede registrar como `extensions` sin un adaptador nuevo. Las dos salidas posibles: (a) capacidad nativa del worker (como `web-fetch`), o (b) envolverlo en HTTP con auth. **Decisión de arquitectura pendiente.**
2. **Mock silencioso por defecto.** `shouldUseMock()` devuelve `!VENICE_API_KEY` cuando `VENICE_MCP_MODE` no está definido: sin clave, las tools devuelven `mock_completed`, `mock_queued`, `mock-queued-123…`. En `main` la regla es "si falta la dependencia, la actividad queda `blocked`; no se simula". Si esto se cablea al worker tal cual, produce resultados falsos.
3. **Doble variable para el mismo proveedor:** `VENICE_API_KEY` (MCP de medios) vs `VENICE_INFERENCE_KEY`/`VENICE_ADMIN_KEY` (inferencia de texto). Riesgo de rotación y de permisos divergentes.
4. **Capacidad de escritura externa:** `venice_generate_image` y `venice_queue_video` **consumen crédito** y crean trabajos en el proveedor. Deben clasificarse como `write` con aprobación humana, no como `read`.
5. `docs/Specs/AVRIL-SWARMY-S01.md` vuelve a aparecer (mismo blob que las otras tres ramas).

**Fortalezas:** el modo `[MOCK]` está **etiquetado** en las respuestas y en la documentación; no se presenta como real. La QA distingue `[REAL]` (55 modelos, cotización) de `[MOCK]` (generación con 0 créditos).

| Acción | Elemento | Archivo / commit | Condición |
|---|---|---|---|
| **Conservar** | Contrato de marketing en el README | `harness/original/marketing/README.md` (`df3c0ae`, `2795f42`) | Correcto respecto a `main`; sin conflicto (README no tocado desde `cf6d06c`). |
| **Conservar** | Fixture reproducible | `harness/original/marketing/briefing_swarmy_s01.json` (`33c3ff0`) | Sin secretos. |
| **Conservar** | QA matrix PASS/FAIL/BLOQUEADO | `docs/QA-MARKETING-VENICE-S01.md` (`2795f42`, `560f2bd`) | Honesto; separa real de mock. |
| **Conservar** | Servidor Venice + README + check | `mcp/venice/server.mjs`, `mcp/venice/README.md`, `script/venice-mcp-check.mjs` (`bb0595c`, `1379222`, `560f2bd`) | Como herramienta **standalone**, no cableada al worker. |
| **Adaptar** | Integración en el runtime | — | Capacidad nativa o wrapper HTTP; `write` + aprobación; forzar `live` y **fail-closed**. |
| **Adaptar** | Variables de entorno | `.env` | Unificar con `VENICE_INFERENCE_KEY` o documentar por qué son claves distintas. |
| **Descartar** | Fallback mock en ejecución real | `shouldUseMock()` | Debe ser imposible en el worker: sin clave → `blocked`. |
| **Validar** | Generación real imagen/video | — | **BLOQUEADO** por saldo 0; solo mock etiquetado. |
| **Validar** | Alineación de schemas con la API oficial | `mcp/venice/server.mjs` | Spot-check contra `docs.venice.ai` (el catálogo de modelos sí es real). |
| **Descartar** | Spec S01 duplicada | `docs/Specs/AVRIL-SWARMY-S01.md` | Igual que en las otras ramas. |

---

## 6. Conflictos y dependencias cruzadas

### 6.1 Archivos tocados por más de una entrega

| Archivo | Quién | Estado |
|---|---|---|
| `src/lib/mcpClient.ts` | Valeria (s01-mcp), Alejandro (swarmy-s01), Kevin (prueba-s01-final) | Todos **anteriores** a `main`; conflicto `add/add` con Valeria. |
| `docs/Specs/AVRIL-SWARMY-S01.md` | Kevin, Alejandro, Valeria, Iván | Blob idéntico `1fd5c44`; importar **una vez** o archivar. |
| `harness/original/*/README.md` | Alejandro (prospecting), Iván (marketing) | Archivos distintos → sin conflicto, pero ambos rompen la convención README/`SOURCE.md`. |
| `script/harness-activity-adapters.mjs` | Valeria (DO) | Solo ella; `main` no lo tocó desde `8849d22`. |
| `script/harness-worker.mjs` | Valeria (DO) | Conflicto con `fd095b8`. |
| `convex/schema.ts`, `convex/extensions.ts`, `convex/lib/extensionPolicy.ts` | Valeria (DO) | Solo ella. |
| `README.md` | Valeria (s01-mcp) | Aditivo; reaplicar sobre el README actual. |

### 6.2 Dependencias

```
Kevin (docs) ──────────────► main + Enterprise connector (externo, env)
Alejandro (docs) ──────────► main (prospección ya integrada)
Iván (docs+fixture) ───────► main (marketing ya integrado)
Iván (Venice MCP) ─────────► DECISIÓN: nativa vs HTTP ──► policy + adapter + activity key
Valeria (s01-mcp docs) ────► modelo Extensions de main (hay que reescribir rutas)
Valeria (DO OAuth) ────────► resolver + worker (despliegue atómico) ──► decisión owner/org
```

Ninguna contribución depende de otra **salvo** el orden interno de Valeria (el OAuth debe existir antes de la integración con Extensions) y la dependencia compartida del stack MCP de S01 (hoy ya resuelta en `main`).

---

## 7. Riesgos de integración

| # | Riesgo | Origen | Severidad | Mitigación |
|---|---|---|---|---|
| R1 | Regresión de seguridad en el cliente MCP (pérdida de SSRF/DNS pinning, redacción, auth headers) | merge de `feat/s01-mcp` | **Alta** | No mergear el branch completo; solo documentación. |
| R2 | Tokens OAuth cifrados en Convex sin ámbito de organización | `feat/digitalocean-oauth` | **Alta** | Decisión explícita + `organizationId`/concesión o store externo. |
| R3 | Ruptura worker↔Convex por cambio de firma del resolver | `feat/digitalocean-oauth` | **Alta** | Campos opcionales + despliegue conjunto + test de contrato. |
| R4 | Resultados simulados presentados como reales | `mcp/venice` mock por defecto | **Alta** | Forzar `live`; sin clave → `blocked`. |
| R5 | Endpoint y tool hardcodeados en la política genérica | `extensionPolicy.ts` | Media | Config por extensión; sin reglas de proveedor en el módulo genérico. |
| R6 | Doble fuente de verdad documental | Kevin §1–§9 vs `SOPORTE_HARNESS_VALIDATION.md` | Media | Una sola doc consolidada. |
| R7 | Documentación que describe rutas/código inexistentes | `S01-EXTENSIONS-CLOSEOUT.md`, `TRELLO_…` | Media | Revalidar o marcar como diseño. |
| R8 | Mojibake en docs y en UI | `S01-EXTENSIONS-CLOSEOUT.md`, `swarmy/page.tsx` | Baja | Corregir UTF-8 antes de mergear. |
| R9 | Conteo erróneo de `blocked`/`completed` | `harness-worker.mjs` `finish()` | Baja | Corregir `stats` por estado. |
| R10 | Dos variables de entorno para Venice | `VENICE_API_KEY` vs `VENICE_INFERENCE_KEY` | Baja | Unificar o documentar. |

**Credenciales:** revisé todas las líneas añadidas por las cinco ramas en busca de claves, tokens, cabeceras `Authorization` con valor y bloques PEM. **No encontré credenciales reales.** Los únicos aciertos son marcadores de prueba (`hidden-private-key`) y expresiones regulares de redacción en las suites de Valeria.

---

## 8. Orden de integración propuesto

Principio: **primero lo que no puede romper nada**, luego lo que solo añade, y al final lo que cambia contratos.

### Fase 0 — Higiene previa (sin código de estudiantes)

1. Abrir ticket del bug de conteo del worker (`script/harness-worker.mjs`, `finish()`).
2. Fijar la política documental: **un documento por arnés**, más `docs/TEAM_CONTRIBUTIONS.md` como índice. Nada de docs paralelos.
3. Decidir el destino de `docs/Specs/AVRIL-SWARMY-S01.md`: histórico en `docs/archive/` o fuera.

### Fase 1 — Kevin (riesgo mínimo, merge limpio)

4. Fusionar **§2 y §10** en `docs/SOPORTE_HARNESS_VALIDATION.md`; corregir la cabecera (rama/commit). No crear `SOPORTE_HARNESS_DASHBOARD.md`.
5. Registrar el bloqueo de conectar/desconectar como pendiente operativo (env del conector), no como fallo de código.

### Fase 2 — Alejandro (docs, merge limpio)

6. Conservar el contrato de prospección, preservando el README original (mover el contrato a `DASHBOARD.md` o a `docs/`).
7. Reanclar "código probado" a `92cc051` y marcar la evidencia como histórica.

### Fase 3 — Iván (docs + herramienta standalone, merge limpio)

8. Mergear README de marketing, fixture y QA matrix.
9. Añadir `mcp/venice/` + `script/venice-mcp-check.mjs` como **herramienta standalone**. **No** cablearla al worker todavía.
10. Abrir la decisión de arquitectura: capacidad nativa vs wrapper HTTP, clasificación `write`, modo `live` obligatorio.

### Fase 4 — Valeria `feat/s01-mcp` (solo documentación)

11. **No mergear el branch.** Extraer únicamente los documentos.
12. Reescribir rutas `/swarmy/extensions` → `/api/orchestration/extensions/*`, corregir UTF-8, marcar Trello como diseño sin código.
13. Revalidar el claim "PASS real" de Extensions contra `main`.

### Fase 5 — Valeria `feat/digitalocean-oauth`, parte A: núcleo OAuth aislado

14. Rebase sobre `92cc051` (resolver conflicto de `harness-worker.mjs`).
15. Entrar con **flag deshabilitado**: schema + rutas + store, sin tocar `extensionPolicy` ni el resolver.
16. Corregir el bug de acentos en la UI.
17. Gate: codegen + typecheck + pruebas locales + revisión de seguridad del modelo de tokens.

### Fase 6 — Valeria `feat/digitalocean-oauth`, parte B: integración con Extensions

18. Solo tras decisión escrita sobre **propietario vs organización** y sobre **tokens en Convex**.
19. Hacer opcionales `tenantId`/`activityId`/`actorAddress` para compatibilidad worker↔Convex.
20. Sustituir el caso especial de política por `tools`/`allowedTools`.
21. Desplegar Convex y worker **juntos**; probar en staging con consentimiento real.

> **No integrar en este orden:** `feat/s01-mcp` completo, `alejandro/feat/swarmy-s01`, `alejandro/feat/s01-backend`, `kevin/prueba-s01-final`, `ivan/feat/s01-tools`. Todos reintroducen el stack S01 ya sustituido.

---

## 9. Validaciones y bloqueos pendientes

| # | Pendiente | Responsable sugerido | Requisito exacto |
|---|---|---|---|
| V1 | Bug de conteo del worker | Ingeniero | Corregir `finish()` y añadir caso a `worker-reactive-check`. |
| V2 | Conectar/desconectar agente | Kevin + Alejandro | Conector Enterprise de staging (`ENTERPRISE_CONNECTOR_URL`/`_TOKEN`). |
| V3 | Decisión propietario↔organización (OAuth DO) | Ingeniero | Documento con modelo de datos, concesión y revocación. |
| V4 | Decisión tokens cifrados en Convex | Ingeniero / seguridad | Aprobar o mover a store server-side. |
| V5 | Codegen y deploy Convex | Ingeniero | `CONVEX_DEPLOYMENT` y deployment autorizado. |
| V6 | Consentimiento real DigitalOcean + Firecrawl | Valeria + ingeniero | Cliente OAuth, redirect HTTPS, cuenta autorizada. |
| V7 | Limpieza de `digitalOceanOAuthStates` | Valeria | Índice por `expiresAt` + mutation interna acotada. |
| V8 | Decisión Venice: nativa vs HTTP | Ingeniero | ADR corto; impacto en policy, adapter y activity key. |
| V9 | Venice real (imagen/video) | Iván | Saldo o clave `INFERENCE` autorizada. |
| V10 | Revalidar evidencia Extensions | Valeria | Repetir contra `/api/orchestration/extensions` de `main`. |
| V11 | Revisión de autoría | Ingeniero | Actualizar `docs/TEAM_CONTRIBUTIONS.md` con estas cuatro entregas. |

---

## 10. Anexo — comandos de verificación (solo lectura)

```bash
# Topología y estado
git fetch origin --prune --tags
git rev-list --left-right --count origin/main...<rama>
git diff --stat origin/main...<rama>          # delta real (tres puntos)

# Conflicto sin tocar el árbol
git merge-tree --write-tree --name-only origin/main <rama>

# Regresión concreta del cliente MCP
git rev-parse origin/main:src/lib/mcpClient.ts
git rev-parse origin/feat/s01-mcp:src/lib/mcpClient.ts
git log --oneline origin/main -- src/lib/mcpClient.ts

# Duplicación documental
diff <(git show origin/main:docs/SOPORTE_HARNESS_VALIDATION.md) \
     <(git show kevin/kevin-e2e-main:docs/SOPORTE_HARNESS_DASHBOARD.md)

# Spec compartida
for r in <ramas>; do git rev-parse "$r:docs/Specs/AVRIL-SWARMY-S01.md"; done
```

---

**Conclusión:** hay muy poco código nuevo que integrar y mucho que **no** se debe integrar. La ruta segura es documentación primero (Kevin → Alejandro → Iván → docs de Valeria) y, por separado, dos expedientes técnicos con decisión explícita: el OAuth de DigitalOcean y el MCP de Venice. El resto de las ramas son el S01 anterior a `main` y quedarían como regresión.
