# Runbook — prueba real de DigitalOcean OAuth en local

**Objetivo:** conectar una cuenta de DigitalOcean desde la interfaz, descubrir herramientas
read-only, asignarlas a un agente y ejecutar una consulta real, usando el dev
`academic-chinchilla-476` (decisión: Opción A, 2026-12-13).

**Sin producción. Sin gasto sin autorización explícita.**

---

## 0. Antes de empezar: dos avisos

1. **Costo.** El Action Gateway documenta "tool invocation charges". Cualquier `tools/call`
   real puede generar cargo. El chat del agente además consume inferencia. **No se ejecutará
   ninguna tool hasta que lo autorices por escrito.**
2. **Alcance.** Este runbook no cambia código. Si algo falla, se documenta; no se improvisa.

---

## 1. Configurar DigitalOcean

### Opción recomendada — cliente público con PKCE (callback local)

DigitalOcean permite clientes públicos registrados por *Dynamic Client Registration* con
callbacks loopback (`localhost`) en cualquier puerto. Es la vía sin túnel ni secreto.

Ejecuta (una sola vez):

```bash
curl -s -X POST https://cloud.digitalocean.com/v1/oauth/register \
  -H 'Content-Type: application/json' \
  -d '{
    "client_name": "Avril Dashboard dev local",
    "client_uri": "http://localhost:3000",
    "redirect_uris": ["http://localhost:3000/api/oauth/digitalocean/callback"],
    "token_endpoint_auth_method": "none",
    "grant_types": ["authorization_code", "refresh_token"],
    "response_types": ["code"]
  }'
```

**Verificado el 2026-12-13:** este endpoint responde 201, acepta
`http://localhost:3000/api/oauth/digitalocean/callback` como redirect (loopback de cliente
público) y el cliente temporal usado para la prueba se eliminó (HTTP 204).
También se comprobó que `/v1/oauth/token` acepta los parámetros en el **body**
`application/x-www-form-urlencoded` (el error devuelto fue de grant inválido, no de parámetros
faltantes), que es como los envía la app.

Guarda:
- `client_id` → va en `DIGITALOCEAN_OAUTH_CLIENT_ID`.
- `registration_access_token` → **no se usa en la app**; si quieres poder borrar/editar el
  cliente después, guárdalo en tu gestor de contraseñas. No lo pongas en el repo.

> Si prefieres no ejecutarlo tú, dímelo y lo registro yo (es un POST sin costo). El
> `client_id` no es secreto.

### Alternativa — aplicación confidencial (para GO comercial)

En <https://cloud.digitalocean.com/account/api/applications> → *Register OAuth Application*:
- **Callback URL:** debe ser **HTTPS** y coincidir exactamente. En local exige túnel
  (`cloudflared`/`ngrok`) o un preview; no sirve `http://localhost` en clientes confidenciales.
- Obtienes `client_id` y `client_secret`.
- Los tokens duran 30 días (frente a 1 h del cliente público).

### Requisito de cuenta (en ambos casos)

- El usuario que consiente debe pertenecer a un equipo con **Action Gateway habilitado**
  (public preview).
- Al consentir se solicita el scope `action_gateway:execute`.
- **Recomendado:** un endpoint con nombre y política de solo lectura. El endpoint por defecto
  (`https://actions.do-ai.run/mcp`) pide aprobación por llamada y la actividad quedará
  `blocked` (no es un fallo de Avril).

---

## 2. Dónde colocar las credenciales

Archivo: `.env.local` en la raíz del repo (ya está en `.gitignore`). **No las pegues en el chat
ni en un commit.**

```env
# Clave dedicada de 32 bytes en base64url (43 caracteres). Genérala con:
# node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
OAUTH_TOKEN_ENCRYPTION_KEY=

DIGITALOCEAN_OAUTH_CLIENT_ID=

# Solo si usas cliente confidencial:
# DIGITALOCEAN_OAUTH_CLIENT_SECRET=

# Callback exacto. Para el cliente público local:
DIGITALOCEAN_OAUTH_REDIRECT_URI=http://localhost:3000/api/oauth/digitalocean/callback

# NO definir DIGITALOCEAN_OAUTH_ENDPOINT_URL (es global y mezcla organizaciones; hallazgo F1).
```

`next dev` y el worker cargan `.env.local` automáticamente; no hace falta exportar nada más
para local. El worker ya necesita además `SWARMY_CONVEX_URL`, `SWARMY_CONVEX_SERVER_SECRET`,
`SWARMY_TENANT_ID`, `SWARMY_WORKSPACE_ID`, que ya están.

Reinicia `next dev` después de editar `.env.local`.

---

## 3. Arrancar

```bash
# Terminal 1 — interfaz (debe ser el puerto 3000)
npm run dev

# Terminal 2 — worker (necesario para ejecutar; sin él la actividad queda queued)
npm run harness:worker
```

Comprueba `http://localhost:3000/api/oauth/digitalocean/status`: sin sesión debe dar 401
(es correcto).

---

## 4. Secuencia en la interfaz

1. Abre <http://localhost:3000> e inicia sesión con una wallet que sea **owner/admin** de la
   organización de prueba. El login deja `organizationId` en la sesión; sin él, las rutas OAuth
   responden 401.
2. Ve a **`/agents/swarmy`**.
3. En el panel **DigitalOcean Action Gateway** pulsa **Conectar cuenta**.
4. En DigitalOcean, inicia sesión, elige el equipo y aprueba el scope
   `action_gateway:execute`.
5. Vuelves a `/agents/swarmy?oauth=connected`; el panel debe mostrar **Conectado** con el
   nombre del equipo y la expiración del token.
6. Pulsa **Descubrir herramientas**. Debe registrar la capacidad
   `digitalocean-action-gateway` y mostrar el número de tools read-only.
7. Ve a **`/agents/office`** → **Equipo** → selecciona el agente → pestaña
   **Capacidades/Extensions** → **Habilitar** la capacidad. Eso crea la asignación con todas
   las tools registradas (todas read-only).
8. En el chat de ese agente, pide:
   > Lista las tools de `digitalocean-action-gateway` y ejecuta `<tool>` sin argumentos.
   El agente usará `list_extension_tools` e `invoke_extension`.
9. El resultado aparece en el chat y la ejecución en **Runs** (`/agents/swarmy`) y en
   Office → agente → **Ejecuciones**.

**Antes del paso 8 necesito tu autorización de costo**: el `tools/call` puede facturar y el
turno de chat consume inferencia.

---

## 5. Qué esperar y qué mirar

| Paso | Éxito | Fallo típico |
|---|---|---|
| Conectar | 302 → consentimiento → `?oauth=connected` | `OAUTH_NOT_CONFIGURED` (falta env/reinicio), `invalid_client` (client_id), `redirect_uri` mismatch |
| Descubrir | capacidad con tools read-only | 409 `OAUTH_NOT_CONNECTED`; 422 `MCP_NO_READ_ONLY_TOOLS`; 502 initialize |
| Asignar | botón pasa a *Deshabilitar* | 403 si tu rol no es admin |
| Ejecutar | estado `completed` y resultado en Runs | `blocked` por `approval_required`; `oauth_unavailable:*`; `queued` sin worker |
| Token expirado | refresh automático | `refresh_failed` → reconectar |

Diagnóstico útil:
- Panel **Ejecuciones** del agente: `httpStatus`, `errorKind`, `errorSource`, `code`.
- Run en `/agents/swarmy`: resumen y error.
- Logs del worker: `MCP digitalocean-action-gateway · <tool> (oauth)`.

---

## 6. Troubleshooting

| Síntoma | Causa probable | Acción |
|---|---|---|
| `/start` 401 | Sin sesión o sin organización activa | Inicia sesión con una wallet con membresía; cambia de organización |
| `/start` 403 `CROSS_SITE_REQUEST` | Abriste `127.0.0.1` y el server espera `localhost` | Usa siempre `http://localhost:3000` |
| `/start` 403 `FORBIDDEN` | Tu rol no es admin/owner | Usa la wallet admin |
| 503 `OAUTH_NOT_CONFIGURED` con `missing` | Falta la variable o no reiniciaste | Edita `.env.local` y reinicia `next dev` |
| `redirect_uri` inválido en DO | No coincide exactamente | Revisa `DIGITALOCEAN_OAUTH_REDIRECT_URI` y el registro |
| Descubrir 422 | El catálogo no trae `readOnlyHint` | No forzar; reportar para allowlist explícita |
| Ejecución `blocked` `approval_required` | Política del endpoint pide aprobación | Configura el endpoint en DO o aprueba allí |
| Ejecución `oauth_unavailable:not_connected` | Conexión borrada/expirada sin refresh | Reconectar |
| `queued` para siempre | Worker apagado | `npm run harness:worker` |

---

## 7. Cómo limpiar

- Desconectar desde el panel: borra el ciphertext local e intenta revocar en DigitalOcean.
  La respuesta indica `remoteGrantRevoked`; si es `false`, el consentimiento remoto sigue vivo
  y debe revocarse en la consola de DigitalOcean.
- Para borrar el cliente público de prueba: usa `registration_access_token` contra
  `DELETE https://cloud.digitalocean.com/v1/oauth/register/<client_id>`.

---

## 8. Qué no hace esta prueba

- No valida escrituras (no están permitidas por diseño).
- No valida multi-organización simultánea (haría falta una segunda org y otra cuenta DO).
- No valida el flujo en producción ni el cliente confidencial.
