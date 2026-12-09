# Arn?s de Prospecci?n B2B & Seats (`prospecting`)

Pipeline ejecutable para prospecci?n, calificaci?n y verificaci?n de candidatos en GitHub (MX / LATAM) orientado a Seats alojados ($6 Day Pass / $15 Trial) y oportunidades B2B, sin env?o de mensajes autom?ticos.

## Arquitectura del Pipeline de 3 Pasos

1. **Paso 1 ? Descubrimiento (`raw_candidates.json`):** Consulta repositorios originales activos (`fork:false`) en la API de GitHub mediante `SEARCH_QUERIES` y guarda los candidatos en bruto para auditor?a.
2. **Paso 2 ? Gate de Verificaci?n (`log_rechazos.json`):**
   - **HTTP 200 OK:** Verifica que `https://github.com/{username}` exista y responda 200.
   - **Actividad m?nima:** Exige al menos **3 repositorios p?blicos originales**.
   - **Coherencia de stack:** Valida se?ales en repositorios o bio (`openclaw`, `mcp`, `agent`, `workflow`, `docker`, `supabase`, `rag`, `automation`, `n8n`, `claude-code`).
   - **Deduplicaci?n hist?rica:** Excluye handles de `LEADS_CICLO_1` y `prospectos_historicos.json`.
   - Registra cada descarte con su motivo t?cnico en `log_rechazos.json`.
3. **Paso 3 ? Persistencia y Top 5 (`prospectos_avril_lab.json` y `top_5_priorizados.json`):**
   - Promueve ?nicamente perfiles `VERIFICADO_OK` con fecha, criterios superados y confianza.
   - `top_5_priorizados.json` exige cita textual exacta del perfil/repo, URL directa y fecha.
   - Actualiza `prospectos_historicos.json` para evitar duplicados entre corridas.

## Comandos Reproducibles

### 1. Ejecuci?n Standalone (Python 3.9+, sin dependencias externas)
```powershell
$env:GITHUB_TOKEN = "tu_github_token" # opcional: sube el l?mite de 60 a 5,000 req/h
Push-Location harnessoriginalprospecting
python prototipo.py
Pop-Location
```

### 2. Validaci?n de Contratos y Ejecuci?n en Convex (`Runs`)
```powershell
node --test script/prospects-adapter-check.mjs script/harness-activities-check.mjs
npx convex dev --once
node ./script/harness-worker.mjs --once --harness=prospecting
```

## M?tricas de Referencia (Corrida Validada)
- **Descubiertos en bruto (`raw_candidates.json`):** 73
- **Rechazados por Gate (`log_rechazos.json`):** 54 (74%)
- **Verificados (`prospectos_avril_lab.json`):** 19 (26% de conversi?n)
- **Contacto automatizado:** 0 mensajes enviados.
