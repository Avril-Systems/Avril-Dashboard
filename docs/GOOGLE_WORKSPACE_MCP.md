# Google Workspace MCP para Avril

**Estado:** código consolidado en `main` (commit base `1745bf2`, incluido en
`83168a0`) y desplegado en Vercel/Convex prod, pero **deshabilitado**: no hay
`GOOGLE_OAUTH_CLIENT_ID`/`SECRET` en producción. La ruta habilitada para Gmail,
Drive y Calendar es el gateway gestionado de DigitalOcean.
**Fecha:** 2026-12-13.

---

## 1. Decisión

Avril **no reimplementa** Gmail, Drive, Docs, Sheets, Calendar ni Tasks. Integra
los **MCP servers remotos oficiales de Google** (Streamable HTTP, GA) y aporta la
capa Avril: OAuth por organización, tokens cifrados, descubrimiento, curación
read-only, permisos y ejecución vía Extensions/worker.

Esto evita duplicar APIs y queda alineado con el *Workspace AI Tools Addendum*
(2027-02-01), que exige MCP/CLI para agentes externos. DigitalOcean Action
Gateway se conserva como proveedor independiente; Google no pasa por DO.

La infraestructura OAuth genérica se recuperó de la rama
`archive/oauth-do-per-cliente` (commits `13d02ed`, `de6024a`, autoría original de
Valeria Ramírez) mediante cherry-pick, y se extendió con Google.

---

## 2. Arquitectura

```text
Admin → /api/oauth/google/start → consentimiento Google
      → /api/oauth/google/callback → tokens AES-256-GCM en Convex

Admin → descubrir → tools/list contra los seis /mcp/v1self
      → filtra allowlist + readOnlyHint + scopes
      → extensiones google-gmail, google-drive, google-docs,
        google-sheets, google-calendar, google-tasks

Agente → list_extension_tools → invoke_extension
      → harnessActivities (cola durable)
      → worker: token de la org (descifra/renueva)
      → MCP Google con Authorization: Bearer
      → resultado con vista previa (sin cuerpos completos)
```

### Packs y tools

| Pack | Endpoint | Tools |
|---|---|---|
| `google-gmail` | `https://gmailmcp.googleapis.com/mcp/v1self` | `search_threads`, `get_thread`, `get_message`, `list_drafts`, `get_draft`, `list_labels` |
| `google-drive` | `https://drivemcp.googleapis.com/mcp/v1self` | `search_files`, `read_file_content`, `get_file_metadata`, `list_recent_files`, `get_shared_drive_metadata`, `list_file_revisions` |
| `google-docs` | `https://docsmcp.googleapis.com/mcp/v1self` | `read_doc` |
| `google-sheets` | `https://sheetsmcp.googleapis.com/mcp/v1self` | `get_spreadsheet`, `get_values` |
| `google-calendar` | `https://calendarmcp.googleapis.com/mcp/v1self` | `list_calendars`, `list_events`, `get_event`, `search_events`, `suggest_time` |
| `google-tasks` | `https://tasksmcp.googleapis.com/mcp/v1self` | `list_task_lists`, `list_tasks`, `get_task` |

`/mcp/v1self` es el endpoint para hosts sin *form elicitation*. Avril no implementa
elicitation; este endpoint omite las tools que siempre requieren aprobación
interactiva y conserva las de lectura.

---

## 3. Google Cloud

Proyecto: `avril-integrations`.

### 3.1 Habilitar servicios MCP

```bash
gcloud services enable \
  gmailmcp.googleapis.com drivemcp.googleapis.com docsmcp.googleapis.com \
  sheetsmcp.googleapis.com calendarmcp.googleapis.com tasksmcp.googleapis.com \
  --project=avril-integrations
```

Las APIs de producto (Gmail, Drive, Docs, Sheets, Calendar) ya están habilitadas.
Tasks MCP no requiere habilitar la API de Tasks por separado.

### 3.2 Cliente OAuth

Google Auth Platform → Clients → Create Client → **Web application**:

- Nombre: `Avril Google Workspace MCP`.
- **Use this client for an AI-powered agent** marcado. Sin esto, Google MCP
  devuelve `invalid token`.
- Authorized redirect URIs:
  - `https://app.avril.life/api/oauth/google/callback`
  - `http://localhost:3000/api/oauth/google/callback`
- Authorized JavaScript origins:
  - `https://app.avril.life`
  - `http://localhost:3000`

No se usa DCR (Google no lo soporta para Workspace MCP). El client ID/secret es
estático y vive solo en servidor.

### 3.3 Consent screen

- User type `External` para servir a organizaciones con dominios distintos;
  `Internal` solo serviría al dominio propio.
- Testing para el piloto (máx. 100 test users; refresh token caduca a los 7 días).
- Data Access: añadir los scopes de la sección 4.

### 3.4 Variables de entorno

```bash
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
GOOGLE_OAUTH_REDIRECT_URI=https://app.avril.life/api/oauth/google/callback
OAUTH_TOKEN_ENCRYPTION_KEY=   # 32 bytes base64url; no reutilizar DASHBOARD_SESSION_SECRET
GOOGLE_MCP_DAILY_QUOTA=100
GOOGLE_MCP_MAX_CONTENT_CHARS=4000
GOOGLE_MCP_MAX_TEXT_CHARS=6000
```

`OAUTH_TOKEN_ENCRYPTION_KEY` debe existir en Next **y** en el worker. Google no
necesita endpoint override: los seis endpoints son fijos.

---

## 4. Scopes (solo lectura)

```text
openid
email
https://www.googleapis.com/auth/gmail.readonly
https://www.googleapis.com/auth/drive.readonly
https://www.googleapis.com/auth/documents.readonly
https://www.googleapis.com/auth/spreadsheets.readonly
https://www.googleapis.com/auth/calendar.calendarlist.readonly
https://www.googleapis.com/auth/calendar.events.readonly
https://www.googleapis.com/auth/calendar.events.freebusy
https://www.googleapis.com/auth/tasks.readonly
```

| Scope | Clasificación |
|---|---|
| `gmail.readonly` | Restricted (verificación + CASA) |
| `drive.readonly` | Restricted (verificación + CASA) |
| `documents.readonly`, `spreadsheets.readonly` | Sensitive |
| `calendar.*.readonly`, `calendar.events.freebusy` | Sensitive |
| `tasks.readonly` | Sensitive |
| `openid`, `email` | Non-sensitive |

Docs y Sheets requieren `drive.readonly` para localizar archivos, así que también
arrastran el requisito de scopes restringidos. Para producción sin CASA, el
perfil posible es Calendar + Tasks.

---

## 5. Seguridad e aislamiento

- **Conexión por organización** (`oauthConnections`, unique `(organizationId, provider)`).
  `ownerAddress` es auditoría, no control de acceso.
- **Tokens cifrados** AES-256-GCM; Convex guarda ciphertext, IV y tag. La clave
  solo existe en Next/worker.
- **AAD Google**: `v1:<organizationId>:google:<access|refresh>`. Un cipher movido
  a otra organización no descifra. DigitalOcean conserva su formato previo.
- **Refresh con lease** para evitar canjes concurrentes. Google normalmente no
  rota refresh token; si no devuelve uno nuevo, se conserva el anterior.
- **Revocación**: al desconectar se revoca el refresh token en
  `https://oauth2.googleapis.com/revoke`; si no existe, el access token.
- **Estado `reauth_required`** para `invalid_grant`/token caducado; el worker
  cierra la actividad como `blocked`, sin loops.
- **Aislamiento de Extensions**: `(organizationId, sessionId, agentKey)`;
  `resolveExtensionInvocationServer` revalida en ejecución.
- **Endpoint exacto**: solo los seis `/mcp/v1self`; no hay endpoints arbitrarios.
- **Solo lectura**: allowlist curada + `readOnlyHint` + `destructiveHint !== true`;
  política deniega `write` en `authMode=oauth`.
- **Cuota interna**: 100 llamadas/org/pack/día (UTC), configurable con
  `config.dailyQuota` o `GOOGLE_MCP_DAILY_QUOTA`. Evita que una org agote la
  cuota del proyecto Google.
- **Resultados**: no se persisten cuerpos completos. El worker trunca strings
  largos y arrays (default 4.000 chars de cuerpo, 6.000 de texto, 500 elementos);
  si el JSON total supera 60.000 chars, guarda solo un resumen con vista previa.
- **Sin secretos en UI/logs/actividades**. `Cache-Control: no-store`.

---

## 6. Flujos

### Conectar
`GET /api/oauth/google/start` → state/PKCE + cookie cifrada → Google →
`GET /api/oauth/google/callback` → consume state → canje → cifra → upsert.
El callback guarda `sub`, email y dominio (`hd`) para mostrar y auditar.

### Descubrir
`POST /api/orchestration/extensions/discover` con
`{"authMode":"oauth","authProvider":"google"}`.
Exige admin y conexión activa; itera los seis servers; omite packs sin scopes;
registra/actualiza las seis extensiones; no asigna tools automáticamente.

### Invocar
`invoke_extension` → `harnessActivities` → worker →
`getOAuthAccessToken(org, 'google')` → `connectMcp(endpoint, Bearer)` →
`tools/call` → política de resultado → Runs.

### Desconectar
`POST /api/oauth/google/disconnect` → admin → revoca refresh → borra fila.
`remoteGrantRevoked` solo es `true` si Google confirmó.

---

## 7. Pruebas

```bash
npm run oauth:check            # 63 tests base OAuth (digitalocean + genéricos)
npm run oauth:google:check     # Google: registry, PKCE, AAD, refresh, revocación, discovery, cuota, resultados
npm run google:mcp:check       # contrato real contra los seis endpoints de Google (sin auth)
npm run google:live:check -- <organizationId>  # tools/call autenticado (tras conectar la cuenta)
npm run typecheck
```

`google:mcp:check` valida en vivo:
- `initialize`/`tools/list` 200 en los seis `/mcp/v1self`;
- las 23 tools curadas existen y son `readOnlyHint: true`;
- `tools/call` sin token responde 401 con `resource_metadata`.

La ejecución autenticada (`tools/call` real) requiere el cliente OAuth y una
cuenta de prueba; se valida después de configurar Google Cloud.

---

## 8. Limitaciones y pendientes

- **Testing**: 100 test users y refresh token de 7 días. No es producción.
- **Producción**: verificación + CASA si se mantienen Gmail/Drive/Docs/Sheets; o
  Calendar/Tasks sin CASA.
- **Una cuenta por organización**: los agentes ven lo que esa cuenta ve. Las
  conexiones individuales y DWD son fases posteriores.
- **Cuota Google**: 5.000 requests/día/proyecto/producto (Standard Tier); la
  cuota interna de Avril es la primera barrera.
- **Tools/schemas de Google** pueden cambiar; la allowlist y el contrato live
  detectan roturas. No se amplía acceso en silencio.
- **Sin elicitation**: si una tool de lectura exigiera aprobación, `v1self` la
  omite. Las escrituras no están habilitadas.
- **Deshabilitado en producción** hasta configurar la app OAuth de Google; no se
  activa por el hecho de que el código esté en `main`.

---

## 9. Autoría

La base OAuth genérica (state/PKCE, cifrado, refresh con lease, rutas
`/api/oauth/[provider]`, descubrimiento read-only y panel) proviene de la rama
`archive/oauth-do-per-cliente`, commits `13d02ed` y `de6024a`, autoría original
de **Valeria Ramírez**, preservada mediante cherry-pick. La extensión Google
(multi-server, scopes, catálogo, AAD, cuota y política de resultados) se añadió
en esta rama.
