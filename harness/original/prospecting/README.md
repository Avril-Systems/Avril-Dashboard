# Arnés de Prospección en el Dashboard — integración, pruebas y límites

- **Autor:** Alejandro Vargas Lazcano
- **Rama:** `feat/prospeccion-router-hermes` (basada en `feat/swarmy-s01` · Compromiso base: `08c6769`)
- **Fecha:** 2026-12-08 / 2026-12-09
- **Entorno:** trabajador local (`script/harness-worker.mjs`) contra Convex `dev:shocking-emu-43…`, inquilino `tenant_swarmy_staging`, espacio de trabajo `ws_swarmy_staging` (entorno de prueba autorizado), organización `mh7ah4xphedrgp0vvn5nqrevys8kbfzp`, sesión `m9751878ed16mgjzm5cbxf17058kba8g` (`Avril Swarmy QA`). No se tocó producción. Sin credenciales en este documento.
- **Repositorio (fork de Alejandro):** `https://github.com/alevarlaz65-afk/Avril-Dashboard/tree/feat/prospeccion-router-hermes` (PR hacia `Avril-Systems/Avril-Dashboard`)
- **Compromiso del código probado:** `08c6769` · **Compromiso de este documento:** el indicado en la cabecera de la rama al momento de la entrega

---

## 1. Qué es

El arnés de Prospección (`harness/original/prospecting/`, `script/harness-prospects-adapter.mjs` y `script/harness-adapters.mjs`) descubre perfiles públicos de desarrolladores, fundadores u organizaciones con señales técnicas verificables, valida evidencia textual literal sin alucinaciones, controla consumo de tokens contra una misión activa y persiste registros deduplicados en **Avril Data** sin enviar mensajes ni correos automatizados.

Prospección aporta tres actividades al Dashboard:

| Actividad | Origen | Qué hace |
| :--- | :--- | :--- |
| `github_discovery_original` | original (arnés de Alejandro, `prototipo.py`) | Ejecuta 7 consultas fijas en GitHub API (`fork:false`), filtra por HTTP 200, ≥3 repositorios públicos originales, señales de stack técnico y exclusión histórica; guarda métricas en **Runs** y artefactos JSON locales. |
| `github_discovery` | adicional (Panel de control, `runProspecting`) | Busca candidatos en GitHub API con `queries` y `maxCandidates` configurables, verifica existencia HTTP 200, ≥3 repositorios y señales técnicas; registra resultados en **Runs** (sin escribir en Avril Data). |
| `discover_prospects` | adicional (Panel de control + Avril Data, `runDiscoverProspects`) | Busca resultados públicos vía extensión MCP (`web_search_exa` / `you-search`), extrae candidatos con LLM bajo reserva previa de presupuesto (`agentMissions`), verifica evidencia textual literal y persiste registros deduplicados en **Avril Data** (`dataRecords`). |

Adicionalmente, en esta entrega se documenta y verifica la integración conversacional aislada con **Hermes Router** (`router/agent-router.mjs`) y **Avril MCP** (`mcp/avril-mcp.mjs`) para agentes externos vinculados por `seatRef`.

---

## 2. Contrato

El catálogo vive en `convex/lib/harnessActivities.ts` y lo comparten UI, API y Convex. Una actividad solo existe si tiene ejecutor registrado en `script/harness-activity-adapters.mjs`.

### 2.1 Entradas

- **`github_discovery_original`** — `{}` (sin parámetros; usa su configuración interna y sus 7 búsquedas en `harness/original/prospecting/prototipo.py`).
- **`github_discovery`** — parámetros opcionales:

| Campo | Tipo | Predeterminado | Rango / Validación |
| :--- | :--- | :--- | :--- |
| `queries` | lista / texto por líneas | consultas base | máx. 7 líneas, ≤200 caracteres c/u |
| `maxCandidates` | número | `20` | `5–40` |

- **`discover_prospects`** — parámetros de búsqueda y destino:

| Campo | Tipo | Predeterminado | Rango / Validación |
| :--- | :--- | :--- | :--- |
| `objective` | texto (requerido) | — | `10–2000` caracteres |
| `collectionKey` | texto (requerido) | — | clave válida en Avril Data (`^[a-z0-9][a-z0-9_-]{1,63}$`) |
| `icp` | texto (opcional) | `""` | ≤`4000` caracteres |
| `entityType` | enum | `"person"` | `"person"` \| `"organization"` \| `"auto"` |
| `quantity` | número | `3` | `1–10` registros nuevos objetivo |
| `sourceKey` | texto (opcional) | automática | clave de extensión MCP asignada (ej. `exa-mcp`) |
| `maxSearches` | número | `5` | `1–5` |
| `maxCandidates` | número | `20` | `1–20` |

**Validación (`src/lib/harnessInput.ts`, `normalizeActivityInput`):** normaliza entradas de UI/API en servidor; rechaza URLs privadas o `localhost` (`normalizePublicUrl`, anti-SSRF), valida rangos y rechaza combinaciones inválidas con `HarnessInputError` (`HTTP 400 BAD_INPUT`).

### 2.2 Salidas

- **`github_discovery_original` (`kind: "prospecting_original"`):** `summary { rawCandidates, verified, rejected, top5, durationMs }`, `items[]`, `rejected[]`.
- **`github_discovery` (`kind: "prospecting"`):** `summary { queries, candidates, verified, rejected }`, `items[]`.
- **`discover_prospects` (`kind: "discover_prospects"`):**

| Campo | Significado |
| :--- | :--- |
| `summary` | `{ requested, entityType, collectionKey, source, searchTool, searches, candidates, reviewed, verified, created, updated, rejected, recordIds[], tokens: { input, output, total }, missionId, stopReason, partial }` |
| `items[]` | Lista de registros persistidos: `{ recordId, created, sourceUrl, values, evidence }` |
| `rejected[]` | Candidatos descartados con motivo exacto (`source_url_not_in_results`, `evidence_too_short`, `evidence_not_found_in_source`, `not_a_person_profile`, `missing_required:<campo>`) |
| `note` | Resumen legible del resultado (p. ej. `"Se guardaron 3 registros nuevos en prospects_verified_live."`) |

**Persistencia en Avril Data (`dataRecords`):** por cada candidato válido hasta `quantity`, el adaptador invoca `data:upsertRecordServer` en modo `upsert`. La colección destino exige `agentAccess: "read_write"`, al menos un campo `type: "url"` de identidad y política de deduplicación (`dedup: { fields: ["url"], mode: "block" }`). Si la URL canonicalizada ya existe en la colección, actualiza el registro existente sin duplicar filas (`updated: true`, incremento de `version`) y conserva trazabilidad en `source: { kind: "agent", agentKey, sessionId, ref: activityId }`.

---

## 3. Adaptador, trabajador y puente Hermes Router / Avril MCP

### 3.1 Flujo de ejecución de Prospección

```text
Dashboard (UI/API)  POST /api/orchestration/harness/activities
        │  normalizeActivityInput  → Convex: harnessActivities (status: queued) + evento activity.assigned
        ▼
script/harness-worker.mjs   (proceso aparte; heartbeat cada 45 s)
        │  claimNextHarnessActivity (claim atómico por tenant/workspace/harnessType)
        │  ACTIVITY_ADAPTERS[activity]  (script/harness-activity-adapters.mjs)
        ▼
 discover_prospects         → runDiscoverProspects (script/harness-prospects-adapter.mjs)
                               1. resolveMission + resolveCollection + resolveSearchCapabilityServer
                               2. MCP search (web_search_exa / you-search) + fetchEvidence
                               3. reserveAgentMissionActivityServer → LLM → settleAgentMissionActivityServer
                               4. validateCandidate (anti-SSRF, isPersonProfileUrl, evidencia literal, esquema)
                               5. data:upsertRecordServer → Avril Data (dataRecords con dedup por url)
 github_discovery           → runProspecting (script/harness-adapters.mjs)
 github_discovery_original  → runOriginalProspecting (script/harness-original-adapters.mjs → prototipo.py)
        ▼
completeHarnessActivity → status completed | failed | blocked (+ result o error) → evento activity.*
```

### 3.2 Flujo conversacional y aislamiento de lectura con Hermes

```text
Dashboard (app/api/chat/respond/route.ts)
        │  detecta orchestrationAgents.meta.external.seatRef → agentTools = []
        │  callAgentRouter (POST /run, Bearer AGENT_ROUTER_TOKEN, runtimeSessionKey)
        ▼
router/agent-router.mjs  (127.0.0.1:4010; SEATS_FILE 0600)
        │  inyecta Authorization: Bearer <seat.apiKey> + X-Hermes-Session-Id + SYSTEM OVERRIDE
        ▼
Runtime Hermes  ──(MCP JSON-RPC 2.0, Bearer <agent-token>)──▶  mcp/avril-mcp.mjs (127.0.0.1:4020)
                                                                sha256(token) → { sessionId, agentKey }
                                                                6 tools read-only aisladas a esa sesión
        ▼
Convex agentChats → persistencia con authorId = agentKey, provider = "agent-router",
                    meta.sources = ["Agent Router · <seatRef>"]
```

**Archivos clave:** `convex/lib/harnessActivities.ts` (catálogo), `src/lib/harnessInput.ts` (validación y anti-SSRF), `script/harness-activity-adapters.mjs` (registro), `script/harness-prospects-adapter.mjs` (`runDiscoverProspects`), `script/harness-adapters.mjs` (`runProspecting`), `script/harness-original-adapters.mjs` (`runOriginalProspecting`), `script/harness-worker.mjs` (trabajador), `router/agent-router.mjs` (proxy HTTP seats), `mcp/avril-mcp.mjs` (servidor MCP read-only), `script/attach-external-seat.mjs` (vinculación de seat), `app/api/chat/respond/route.ts` (atribución en chat).

**Reglas:** el Dashboard no ejecuta nada, solo encola y muestra. Un estado pasa a `completed` solo si el trabajador terminó y guardó resultado; si falta misión/colección o un proveedor externo limita por cuota, queda `blocked` con motivo sin inventar registros. Los secretos y llaves API nunca se guardan en Convex, ni en `SEATS_FILE`/`MCP_TOKENS_FILE` expuestos, ni en logs.

---

## 4. Recorrido de Team a Runs (y Avril Data)

1. Abrir `/agents/swarmy` (o **Runs** en el menú) y seleccionar el **Arnés de Prospección** (`prospecting`).
2. Elegir la actividad: `discover_prospects` (indicando `objective`, `icp`, `collectionKey` con `agentAccess: "read_write"` y `missionId` activo), `github_discovery` o `github_discovery_original`.
3. Pulsar **Asignar actividad** → se genera un `runId` y la actividad queda `queued` en Convex.
4. El trabajador (`node ./script/harness-worker.mjs --once --harness=prospecting`) reclama la actividad (`running`), ejecuta búsqueda/extracción/validación y la cierra (`completed` / `failed` / `blocked`).
5. En **Runs** (`includeResult=true`) se visualiza el resumen, métricas de tokens, candidatos aceptados/rechazados y `recordIds`; en **Avril Data** (`dataRecords`) aparecen los registros persistidos con `dedupKey` y `version`.

---

## 5. Comandos para reproducir

```powershell
# Dependencias (una vez)
npm install

# Worker de prospección (requiere .env.local con NEXT_PUBLIC_CONVEX_URL, SWARMY_CONVEX_SERVER_SECRET,
# SWARMY_TENANT_ID, SWARMY_WORKSPACE_ID y credenciales de inferencia en RAM)
node ./script/harness-worker.mjs --once --harness=prospecting

# Pruebas unitarias de contratos, filtros y adaptador
node --test script/prospects-adapter-check.mjs script/harness-activities-check.mjs

# Ejecución standalone del prototipo original en Python (sin Dashboard)
Push-Location harness\original\prospecting
python prototipo.py
Pop-Location

# Vincular / retirar seat externo Hermes en una sesión (dry-run)
node script/attach-external-seat.mjs --session-id=<sessionId> --agent-key=prospecting --seat-ref="hermes:enterprise:hermes_test_01" --dry-run

# Inspeccionar colecciones y registros persistidos en Avril Data
npx convex data dataCollections --format json
npx convex data dataRecords --format json
```

---

## 6. Resultados de pruebas

Estados: **PASS** = ejecutado y verificado en vivo; **PENDIENTE** = aún no ejecutado; **BLOQUEADO** = no se puede ejecutar en el entorno actual, con motivo técnico documentado.

| # | Prueba | Resultado | Evidencia | Pasos para repetir |
| :-: | :--- | :---: | :--- | :--- |
| **1** | Catálogo y validadores de prospección (`harnessActivities` + `harnessInput` + `prospects-adapter`) | **PASS** | Contratos verificados en `convex/lib/harnessActivities.ts`, `src/lib/harnessInput.ts` y `script/harness-prospects-adapter.mjs` (anti-SSRF, `isPersonProfileUrl`, validación de esquema). | `node --test script/prospects-adapter-check.mjs script/harness-activities-check.mjs` |
| **2** | `github_discovery_original` en `Runs` | **PASS** | Ejecución en `dev:shocking-emu-43`: **71** candidatos crudos procesados → **5** perfiles verificados (`xxczaki`, `lifekit-hq`, `runkids`, `frod27`, `hi-harness`) registrados en `Runs`. | Asignar `github_discovery_original` → `node ./script/harness-worker.mjs --once --harness=prospecting` |
| **3** | `github_discovery` sin `GITHUB_TOKEN` (manejo de rate limit sin inventar resultados) | **BLOQUEADO** *(justificado)* | `_id: p575m11bp1cebd2f6sbn5f5cxs8kremd` y `p57fq6fc3xntdck467am3kqwyx8krpqt`: GitHub rechazó peticiones anónimas por IP (`API rate limit exceeded for 201.114.110.29`). El adaptador cerró en `blocked` con `0` registros inventados. | Asignar `github_discovery` sin `GITHUB_TOKEN` en RAM → `node ./script/harness-worker.mjs --once --harness=prospecting` |
| **4** | `discover_prospects` con validación estricta de esquema (`missing_required:name`) | **PASS** | `act_mxgfs0qd_we0opv` (`_id: p573jjk4eqfwwda8gwmgej5k658ksxfx`, 2026-12-09 18:04Z): conectó a `exa-mcp` (`27` candidatos) e inferencia NVIDIA (`7,294` tokens liquidados en misión `qd73khy6t17p185186zv658e058kswx3`); descartó `6` candidatos con `missing_required:name` al faltar nombre explícito en snippet, cerró `completed` (`partial: true`) con `0` registros inválidos escritos en `prospects_avril_staging`. | Encolar `discover_prospects` contra colección con `name` obligatorio y snippets sin nombre completo → ejecutar worker |
| **5** | `discover_prospects` extremo a extremo con persistencia en Avril Data (`prospects_verified_live`) | **PASS** | **Corrida 1** (`act_mxgfud7y_74c1t7` / `run_discover_persist_1796839497104`, 2026-12-09 18:06Z): `status: completed` (`target_reached`), `27` candidatos, `3` verificados, **`3` creados** en colección `prospects_verified_live` (`qs7czpvn5f81v5gwxxwp5gfmvh8ksqen`): `r97bfex8rgcjtwq7ddqgw7w9fn8kr9yj` (`https://alexnahas.com/`), `r97a7zc39dqbrbe4xf3w85zz7s8ksw0r` (`https://github.com/ramedina-ia`), `r97c1yjw5rvjgxd31kv4j94fes8ksk3f` (`https://es.ivanluna.dev/mi-cv`). Tokens: `7,211` (`1,632` in / `5,579` out). | Crear colección `read_write` con campo `url` → asignar `discover_prospects` con misión activa → ejecutar worker → `npx convex data dataRecords --format json` |
| **6** | `discover_prospects` deduplicación en vivo en Avril Data | **PASS** | **Corrida 2** (`act_mxgfudc3_n33vm6` / `run_discover_dedup_1796839497278`, 2026-12-09 18:06Z): `status: completed` (`target_reached`), `28` candidatos, `5` verificados, **`3` nuevos creados** (`r9712a2zqt8xfddaz48y0a7yy18ksegm`, `r972ge4q1f2eq0tjyn09qj3mex8ks9ns`, `r97d1ehgjbchvw7c6rwyh5epr18krff7`) + **`2` deduplicados actualizados** (`alexnahas.com` y `github.com/ramedina-ia` subieron a `version: 2` por `dedupKey` de `url` sin duplicar filas; total `6` documentos activos en `dataRecords`). Tokens: `6,923` (`1,681` in / `5,242` out). | Re-ejecutar `discover_prospects` sobre la misma colección `prospects_verified_live` → verificar `updated: 2` y `version: 2` en `dataRecords` |
| **7** | Hermes Router (`agent-router.mjs`) + Avril MCP (`avril-mcp.mjs`) + Atribución en Chat (`respond/route.ts`) | **PASS** | • `attach-external-seat.mjs --dry-run`: vincula `meta.external` en `m9751878ed16mgjzm5cbxf17058kba8g` (`prospecting` → `hermes:enterprise:hermes_test_01`).<br>• `agent-router.mjs`: rechaza sin `Bearer` (`HTTP 401`) y seat inexistente (`HTTP 404`); `POST /run` (`HTTP 200`, `23 ms`) propaga `X-Hermes-Session-Id: avril:m9751878ed16mgjzm5cbxf17058kba8g:prospecting` e inyecta `SYSTEM OVERRIDE` sin filtrar `ROUTER_TOKEN` ni `apiKey`.<br>• `avril-mcp.mjs`: rechaza sin token (`HTTP 401`), expone `6` tools read-only ligadas por SHA-256 a `(sessionId, agentKey)` y rechaza `get_activity_result` sobre actividades ajenas (`isError: true`).<br>• `app/api/chat/respond/route.ts` (L1349–1855): enruta deterministamente si `meta.external.seatRef` existe, bloquea con `409 AGENT_DISCONNECTED` si `connected === false` y guarda bajo `authorId = agentKey` con `meta.sources = ["Agent Router · <seatRef>"]`. | Levantar `router/agent-router.mjs` y `mcp/avril-mcp.mjs` contra Convex real y mock de Hermes → ejecutar suite HTTP/JSON-RPC |
| **8** | Turno conversacional en vivo desde UI contra servidor Hermes remoto desplegado | **BLOQUEADO** *(sin host remoto en staging local)* | El enrutamiento y la atribución en el Dashboard están implementados y verificados contra Convex real + mock local (prueba 7), pero `.env.local` del entorno de prueba local no tiene un servidor Hermes remoto levantado (`AGENT_ROUTER_URL` / `AGENT_ROUTER_TOKEN` apuntando a VPS). | Configurar `AGENT_ROUTER_URL`, `AGENT_ROUTER_TOKEN` y `SEATS_FILE` con endpoint Hermes vivo → enviar mensaje al agente en `/agents/office` |

**Observaciones y nota de esquema:**
- En una corrida previa con `you-com-free` (`p57ctmnzd0h6yagr032e9p8qzn8kreqk`), el endpoint gratuito devolvió `rate_limited: MCP tool returned an error` y el worker cerró en `blocked` sin inventar registros. Al registrar `exa-mcp` (`https://mcp.exa.ai/mcp`, `web_search_exa`), las búsquedas devolvieron 27–28 candidatos por consulta.
- **Nota de esquema en Avril Data:** `discover_prospects` no inventa nombres si el snippet público no contiene el nombre completo de la persona. Cuando la colección exige `name` como `required: true` (`prospects_avril_staging`), los perfiles de GitHub/web sin nombre explícito en el texto se rechazan limpiamente (`missing_required:name`); cuando `url` es la identidad obligatoria y `name` es opcional (`prospects_verified_live`), se persisten los `6` registros con su cita textual exacta (`evidence`).

---

## 7. Pasos de las pruebas pendientes

### 7.1 `github_discovery` desbloqueado con `GITHUB_TOKEN`
1. Definir `$env:GITHUB_TOKEN = "<PAT_publico>"` en la sesión de PowerShell del trabajador (sin guardarlo en `.env.local`).
2. Asignar `github_discovery` desde **Runs** con `queries: ["topic:mcp language:TypeScript"]` y `maxCandidates: 5`.
3. Ejecutar `node ./script/harness-worker.mjs --once --harness=prospecting`.
4. **Esperado:** estado `completed` en **Runs** con candidatos verificados (HTTP 200, ≥3 repositorios originales, señales técnicas).

### 7.2 Turno conversacional extremo a extremo con Hermes Router desplegado
1. Levantar `router/agent-router.mjs` (`127.0.0.1:4010`) y `mcp/avril-mcp.mjs` (`127.0.0.1:4020`) con `SEATS_FILE` y `MCP_TOKENS_FILE` (`0600`).
2. Ejecutar `node script/attach-external-seat.mjs --session-id=<sessionId> --agent-key=prospecting --seat-ref="hermes:enterprise:hermes_test_01"`.
3. Enviar un mensaje al agente desde el chat de `/agents/office`.
4. **Esperado:** Hermes consulta `get_session_context` / `list_activities` vía `avril-mcp`, responde con contexto real de la sesión y el mensaje se guarda con `authorId: "prospecting"` y fuente `Agent Router · hermes:enterprise:hermes_test_01`.

---

## 8. Límites conocidos

- **Ejecución del trabajador:** el Dashboard no arranca `script/harness-worker.mjs` desde el navegador; sin trabajador activo las actividades permanecen `queued`.
- **Prerrequisitos obligatorios de `discover_prospects`:** requiere (1) `missionId` activo con `availableTokens > 0` perteneciente a la misma `organizationId` y `sessionId`, (2) colección en Avril Data con `agentAccess: "read_write"` y un campo `type: "url"`, (3) extensión MCP de búsqueda habilitada y asignada al agente, y (4) variables de inferencia (`INFERENCE_API_KEY`, `INFERENCE_BASE_URL`, `INFERENCE_MODEL`). Si falta cualquiera, cierra en `blocked`.
- **Cero contacto automatizado:** Prospección no extrae emails/teléfonos ni envía mensajes o correos; fuerza `contacted: false` si el campo existe en la colección.
- **Límite de tasa en GitHub API:** sin `GITHUB_TOKEN`, `github_discovery` comparte el límite anónimo por IP (`60 req/h`) y puede bloquearse con `API rate limit exceeded`.
- **Alcance de fase (F1 vs. F2/F3):** la integración actual con Hermes Router y Avril MCP cubre turnos conversacionales (`POST /run`) y lectura aislada del plano de control (`6` tools en `avril-mcp.mjs`); la delegación de actividades desde Hermes hacia `harnessActivities` (F2) y la escritura de registros en Avril Data vía MCP (F3) quedan para la siguiente fase.