# Arnés de Prospección (`prospecting`) — Contrato, Pipeline y Persistencia

Documentación técnica y operativa del arnés `prospecting` en Avril Dashboard (`harness/original/prospecting`, `script/harness-prospects-adapter.mjs` y `script/harness-worker.mjs`), con comandos reproducibles para ejecución controlada en **Runs** y persistencia deduplicada en **Avril Data**.

---

## 1. Contrato de Actividades (`harnessType: "prospecting"`)

Definido en `convex/lib/harnessActivities.ts` y normalizado en servidor por `src/lib/harnessInput.ts` (`normalizeActivityInput`):

| Actividad | Entrada (`input`) | Salida y destino |
| :--- | :--- | :--- |
| **`discover_prospects`** | `objective` (string, 10–2000 chars, req.), `collectionKey` (string `[a-z0-9_-]`, req.), `icp?` (string, ≤4000), `entityType?` (`"person"` \| `"organization"` \| `"auto"`, default `"person"`), `quantity?` (1–10, default `3`), `sourceKey?` (extensión preferida), `maxSearches?` (1–5, default `5`), `maxCandidates?` (1–20, default `20`). | **Runs** (`harnessActivities.result`) + **Avril Data** (`dataRecords` vía `data:upsertRecordServer`). |
| **`github_discovery`** | `queries?` (hasta 7 líneas, ≤200 chars c/u), `maxCandidates?` (5–40, default `20`). | **Runs** (`harnessActivities.result`, sin escritura en Avril Data). |
| **`github_discovery_original`** | `{}` (sin parámetros; ejecuta `harness/original/prospecting/prototipo.py` con sus 7 consultas base). | **Runs** (`harnessActivities.result`) + artefactos locales JSON. |

---

## 2. Adaptador y Worker (`script/harness-prospects-adapter.mjs` & `script/harness-worker.mjs`)

1. **Reclamo y aislamiento (`script/harness-worker.mjs`):**
   - Reclama actividades en cola mediante `claimNextHarnessActivity` filtrado por `tenantId`, `workspaceId` y `harnessType: "prospecting"`.
   - Ejecuta el adaptador en servidor con `ctx.log` para trazabilidad en tiempo real; nunca expone credenciales al cliente.
   - Si falta algún prerrequisito operativo o un proveedor externo rechaza por cuota/rate limit, lanza `AdapterBlockedError` y cierra la actividad con `status: "blocked"` sin fabricar resultados.
2. **Validación previa de misión, colección y capacidad (`runDiscoverProspects`):**
   - **`resolveMission`:** Exige `missionId` activo (`status === "active"`) perteneciente a la misma `organizationId` y `sessionId`, con saldo disponible (`availableTokens > 0`).
   - **`resolveCollection`:** Verifica en `data:getCollectionServer` que `collectionKey` exista en la organización, tenga `agentAccess === "read_write"` y defina al menos un campo `type: "url"` de identidad.
   - **`resolveSearchCapabilityServer`:** Resuelve una extensión MCP habilitada y asignada al agente (`web_search_exa` o `you-search`).
3. **Reserva y liquidación de presupuesto (`reserveBudget` / `settleBudget` / `releaseBudget`):**
   - Calcula `computeInferenceReservation(promptChars, maxOutputTokens)` antes de llamar al LLM y reserva tokens en `agentMissions` (`reserveAgentMissionActivityServer`).
   - Liquida consumo real (`promptTokens` + `completionTokens`) con `settleAgentMissionActivityServer` o libera la reserva en `finally` (`releaseAgentMissionActivityServer`) si ocurre un error previo.

---

## 3. Filtros y Gate de Verificación

### A. Flujo `discover_prospects` (`validateCandidate` en `script/harness-prospects-adapter.mjs`)
- **Anti-SSRF y canonicalización (`normalizePublicUrl` / `safeCanonicalUrl`):** Solo acepta `http://` o `https://` públicos; bloquea `localhost`, `.local`, `.internal`, rangos IPv4 privados (`10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `100.64/10`), IPv6 local y credenciales embebidas.
- **Filtro de perfil individual (`isPersonProfileUrl`):** Cuando `entityType === "person"`, descarta organizaciones (`/orgs`), tópicos (`/topics`), repositorios con subrutas (`github.com/<user>/<repo>`) y rutas no personales en LinkedIn/X/Crunchbase/Medium.
- **Evidencia textual verificada:** Exige `evidence` de ≥20 caracteres presente literalmente en el texto recuperado por búsqueda o `fetchEvidence` (`web_fetch_exa` / fetch de hasta 8 URLs). Rechaza candidatos si `sourceUrl` no proviene de los resultados reales (`source_url_not_in_results` / `evidence_not_found_in_source`).
- **Conformidad de esquema y no contacto:** Valida tipos (`string`, `number`, `boolean`, `select`, `url`) y campos `required` de la colección destino, fuerza `contacted: false` si existe el campo y prohíbe extraer emails o teléfonos.

### B. Flujo `github_discovery_original` (`harness/original/prospecting/prototipo.py`)
1. **Descubrimiento (`raw_candidates.json`):** Busca repositorios originales (`fork:false`) en GitHub API.
2. **Gate (`log_rechazos.json`):** Exige HTTP 200 en `https://github.com/{username}`, ≥3 repositorios públicos originales, señales técnicas (`openclaw`, `mcp`, `agent`, `workflow`, `docker`, `supabase`, `rag`, `automation`, `n8n`, `claude-code`) y exclusión de históricos (`LEADS_CICLO_1` y `prospectos_historicos.json`).
3. **Salida (`prospectos_avril_lab.json` y `top_5_priorizados.json`):** Promueve perfiles `VERIFICADO_OK` con cita textual, URL directa y fecha.

---

## 4. Contrato de Resultado en `Runs`

Al finalizar, `completeHarnessActivity` guarda en `harnessActivities.result` (visible en el panel **Runs**):

```json
{
  "kind": "discover_prospects",
  "summary": {
    "requested": 3,
    "entityType": "person",
    "collectionKey": "prospects_verified_live",
    "source": "exa-mcp",
    "searchTool": "web_search_exa",
    "searches": 1,
    "candidates": 28,
    "reviewed": 8,
    "verified": 5,
    "created": 3,
    "updated": 2,
    "rejected": 3,
    "recordIds": ["r97..."],
    "tokens": { "input": 1681, "output": 5242, "total": 6923 },
    "missionId": "qd73khy6t17p185186zv658e058kswx3",
    "stopReason": "target_reached",
    "partial": false
  },
  "items": [
    {
      "recordId": "r97...",
      "created": true,
      "sourceUrl": "[https://github.com/wshobson](https://github.com/wshobson)",
      "values": { "url": "[https://github.com/wshobson](https://github.com/wshobson)", "evidence": "..." },
      "evidence": "..."
    }
  ],
  "rejected": [
    { "sourceUrl": "[https://example.com/org](https://example.com/org)", "reason": "not_a_person_profile" }
  ],
  "note": "Se guardaron 3 registros nuevos en prospects_verified_live."
}
```

---

## 5. Persistencia y Deduplicación en Avril Data

Cada candidato verificado hasta `quantity` se persiste invocando `data:upsertRecordServer`:
- **Trazabilidad:** Registra `organizationId`, `collectionKey`, `actor: agentKey`, `actorKind: "agent"`, `sessionId`, `sourceActivityId: ctx.activityId` y campos automáticos de procedencia si existen en el esquema (`agent_key`, `activity_id`, `source_query`, `captured_at`, `qualification`).
- **Deduplicación determinista:** La colección destino define política de deduplicación sobre el campo URL (`dedup: { fields: ["url"], mode: "block" }`).
  - **Primera aparición:** Crea el registro en `dataRecords` (`created: true`, `version: 1`).
  - **Corridas posteriores con la misma URL canonicalizada:** Detecta colisión por `dedupKey`, actualiza el registro existente sin duplicar filas (`updated: true`, `version: 2`) y lo contabiliza en `summary.updated`.

---

## 6. Comandos Reproducibles

### 1. Pruebas unitarias de contrato, filtros y adaptador
```powershell
node --test script/prospects-adapter-check.mjs script/harness-activities-check.mjs
```

### 2. Sincronizar esquema/funciones Convex y drenar cola del worker
```powershell
npx convex dev --once
node ./script/harness-worker.mjs --once --harness=prospecting
```

### 3. Ejecución standalone del prototipo Python (`github_discovery_original`)
```powershell
$env:GITHUB_TOKEN = "tu_token_github" # opcional: evita rate limit anónimo por IP
Push-Location harness\original\prospecting
python prototipo.py
Pop-Location
```

### 4. Vinculación de seat externo Hermes y guía completa
Consultar `docs/PROSPECTING_AND_HERMES_INTEGRATION.md` y vincular un seat sin reiniciar servicios:
```powershell
node script/attach-external-seat.mjs --session-id=<sessionId> --agent-key=prospecting --seat-ref="hermes:enterprise:hermes_test_01"
```
