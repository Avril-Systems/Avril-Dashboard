> **ARCHIVADO — documento histórico, no es la ruta vigente.**
>
> El flujo “OAuth de DigitalOcean por cliente” fue **descartado** como modelo de
> producto: obligaba al cliente a conectar una cuenta de DigitalOcean. La ruta
> vigente es [`DIGITALOCEAN_ACTION_GATEWAY.md`](./DIGITALOCEAN_ACTION_GATEWAY.md):
> Avril usa un token de servicio y un actor/endpoint por organización; el cliente
> conecta sus propias cuentas de Gmail, Drive, Calendar, GitHub, Notion, etc.
>
> Se conserva este documento solo como referencia de la infraestructura OAuth
> genérica (PKCE, state, cifrado) que luego se reutilizó para Google.
>
> ---

# DigitalOcean Action Gateway — OAuth por organización

**Estado:** implementado en la rama `feat/oauth-action-gateway` (base `ab95f25`) y
validado en la fase 2.1. Esquema y funciones están desplegados en el dev
`dev:academic-chinchilla-476` (no producción). **Sin merge y sin ejecuciones reales
contra DigitalOcean.**
Auditoría, evidencia y bloqueos: [`OAUTH_ACTION_GATEWAY_VALIDATION.md`](./OAUTH_ACTION_GATEWAY_VALIDATION.md).
Las pruebas de este documento son simuladas; se indica explícitamente qué queda
sin verificar.

---

## 1. Contrato oficial verificado

Consultado el 2026-12-13 en la documentación de DigitalOcean:

| Tema | Fuente | Dato usado |
|---|---|---|
| Action Gateway | [Quickstart](https://docs.digitalocean.com/products/managed-agents/action-gateway/quickstart/) | Producto en *public preview*; MCP por defecto en `https://actions.do-ai.run/mcp`; endpoints con nombre usan una URL propia. |
| Plano de datos | [Data Plane API](https://docs.digitalocean.com/reference/api/reference/action-gateway-data-plane/) | Bearer token; scope `action_gateway:execute`; `X-Session-Id`/`X-Endpoint-Id`; `X-Actor-Id` opcional; `requires_approval` en la política. |
| OAuth | [OAuth API](https://docs.digitalocean.com/reference/api/oauth/) | Authorization Code; PKCE S256; clientes públicos (sin secret, tokens de **1 h**) y confidenciales (con secret, **30 días**); refresh de **un solo uso**; `/revoke`. |
| Endpoints | Conexión MCP | [Connect Action Gateway](https://docs.digitalocean.com/products/managed-agents/action-gateway/how-to/connect-action-gateway/) | Las conexiones a proveedores (Firecrawl, etc.) se autorizan del lado de DigitalOcean para el `actor_id` del endpoint. |

Consecuencia de diseño: **Avril no gestiona OAuth por proveedor de herramientas**
(Firecrawl, Trello, GitHub…). Gestiona una conexión OAuth de DigitalOcean por
organización; las conexiones de proveedor viven en el Action Gateway.

---

## 2. Decisiones arquitectónicas

1. **Conexión por organización, autorizada por una persona.**
   `oauthConnections` se indexa por `(organizationId, provider)`. Conectar y
   desconectar exige rol `admin` (o `owner`); usar la capacidad a través de
   Extensions exige `operator`. `ownerAddress` se guarda para auditoría, **no**
   como control de acceso. Esto resuelve la decisión pendiente del PR #14:
   el token pertenece a la organización, no a la wallet que consintió.

2. **Tokens cifrados dentro de Convex, clave fuera de Convex.**
   Convex guarda `ciphertext`, `iv` y `tag` (AES-256-GCM). La clave
   (`OAUTH_TOKEN_ENCRYPTION_KEY`) solo existe en los procesos de servidor (Next y
   worker). Convex **nunca** descifra, nunca ve el token y no necesita la clave.

3. **Reutilización de Extensions, no un backend paralelo.**
   La integración es una fila de `extensions` con `authMode: 'oauth'` y
   `authProvider: 'digitalocean'`. Se reutilizan descubrimiento, asignación por
   agente, `authorize`/`enqueue`, la cola `harnessActivities`, el worker y Runs.
   No hay rutas `/swarmy/extensions` ni ejecutores compartidos nuevos.

4. **Read-only de extremo a extremo.**
   El descubrimiento solo registra tools con `annotations.readOnlyHint === true`
   (sin anotación se asume write y se descarta), y excluye los meta-tools
   `action_invoke` y `action_code` —el primero puede invocar cualquier
   herramienta, incluidas escrituras, y el segundo ejecuta código—. La política
   (`decideExtensionInvocation`) vuelve a denegar cualquier tool `write` en
   `authMode=oauth` y cualquier endpoint fuera del host del proveedor.

5. **Sin cambios de contrato en el resolver existente.**
   `resolveExtensionInvocationServer` conserva sus argumentos y solo añade
   `authMode`/`authProvider` a la respuesta. El PR #14 añadía `tenantId`,
   `activityId` y `actorAddress` obligatorios, lo que obligaba a desplegar Convex y
   worker a la vez; aquí el worker lee la conexión por organización con el secreto
   de servidor y revalida el resto con el resolver actual.

6. **Registro de proveedores, no generalización prematura.**
   `convex/lib/oauthProviders.ts` describe endpoints, scopes, host permitido y
   PKCE. Hay un proveedor. Las rutas son `/api/oauth/[provider]/*`, de modo que
   añadir otro proveedor es una entrada de registro y su configuración, sin tocar
   el flujo.

---

## 3. Modelo de datos

| Tabla | Contenido | Notas |
|---|---|---|
| `oauthConnections` | org, provider, status, ownerAddress (auditoría), cuenta/equipo, scope, `endpointUrl`, cipher de access/refresh, `expiresAt`, lease de refresh, `lastError` | Índices `by_org_provider`, `by_org`. Sin plaintext. |
| `oauthStates` | `stateHash`, org, provider, actor, `redirectUri`, `expiresAt` | Solo el hash SHA-256; el state y el `code_verifier` van cifrados en cookie HttpOnly. |
| `extensions` | + `authMode: 'oauth'`, + `authProvider` | El resto del modelo no cambia. |

---

## 4. Flujos

### 4.1 Conectar

```
GET /api/oauth/digitalocean/start
  sesión + misma origen + rate limit
  → crea state (32 B) y PKCE S256
  → Convex: registerOAuthStateServer (hash, expiración, admin revalidado)
  → cookie HttpOnly/Secure/SameSite=Lax con {state, verifier} cifrados
  → 302 a cloud.digitalocean.com/v1/oauth/authorize?…&code_challenge=…

GET /api/oauth/digitalocean/callback
  → abre cookie, compara state (timing-safe), verifica provider/org/actor/redirect
  → Convex: consumeOAuthStateServer (borrado atómico, un solo uso)
  → POST /v1/oauth/token (code + verifier [+ client_secret si está configurado])
  → cifra access/refresh y upsertOAuthConnectionServer (admin revalidado)
  → 302 a /agents/swarmy?oauth=connected
```

Cualquier fallo vuelve con `?oauth=error&reason=<código estable>`; nunca se
propaga el cuerpo del proveedor.

### 4.2 Descubrir

```
POST /api/orchestration/extensions/discover  { authMode: 'oauth', authProvider }
  → Convex: assertOAuthAdminServer
  → descifra/renueva token, connectMcp(endpoint, headers: Bearer)
  → tools/list → selectReadOnlyTools
  → upsertExtensionServer (tools read-only)
```

### 4.3 Invocar

```
agente → invoke_extension → enqueueExtensionInvocationServer (misma cola)
worker → resolveExtensionInvocationServer (authMode/authProvider)
       → getOAuthAccessToken (descifra; refresca con lease si hace falta)
       → connectMcp(endpoint, { Authorization: Bearer … })
       → tools/call → resultado en Runs
```

Si el Action Gateway responde `requires_approval`, la actividad se cierra como
`blocked` (no como éxito): la aprobación es de DigitalOcean, no de Avril.

### 4.4 Desconectar

```
POST /api/oauth/digitalocean/disconnect
  → Convex: getOAuthConnectionForAdminServer (admin ANTES de tocar al proveedor)
  → POST /v1/oauth/revoke con Bearer
  → deleteOAuthConnectionServer
  → { deleted, remoteGrantRevoked }   ← nunca se asume la revocación remota
```

---

## 5. Controles de seguridad

| Riesgo | Control |
|---|---|
| Token a un host ajeno | `isProviderEndpoint`: HTTPS, sin credenciales/query/hash, host exacto de la allowlist. Se valida al guardar, al descubrir y al invocar. |
| State reutilizado o fijado | Hash en Convex + cookie cifrada; comparación timing-safe; consumo atómico; expiración ≤ 15 min. |
| CSRF en el inicio | `sec-fetch-site` + comparación de `Origin`. |
| Escrituras vía meta-tools | `action_invoke`/`action_code` excluidos del registro; política deniega `write`. |
| Refresh token canjeado dos veces | Lease con expiración en Convex (`claim`/`commit`/`release`); el refresh de DO es de un solo uso. |
| Fuga por logs | Ni tokens ni cabeceras se persisten; errores del proveedor se reducen a un código. |
| Fuga por caché | `Cache-Control: no-store` y `Referrer-Policy: no-referrer` en todas las respuestas. |
| Cross-tenant | Todo exige `serverSecret` + `requireOrgRole`; el worker recibe el `organizationId` de la actividad y el resolver revalida la sesión. |

---

## 6. Reutilizado, reconstruido y descartado del PR #14

**Reutilizado (patrones):** PKCE S256, state cifrado en cookie + hash de un solo
uso en Convex, lease de refresh, respuestas `no-store`, validación de
propietario/actor en el callback.

**Reconstruido:** el modelo de datos (org-scoped, genérico por proveedor), el
cifrado (módulo propio con `node:crypto`), las rutas (namespace `/api/oauth`),
el runtime de refresh y el panel de UI (sin cadenas corruptas).

**Descartado:** `convex/digitalOceanOAuth.ts` tal cual, los tokens por wallet sin
organización, la allowlist de endpoint/tool hardcodeada en la política genérica,
el cambio de firma de `resolveExtensionInvocationServer`, el endpoint con UUID
incrustado y el runbook de un Preview concreto.

---

## 7. Pruebas

Todas **simuladas**: base Convex en memoria, MCP inyectado y `fetch` simulado.
`npm run oauth:check` → **63/63**.

| Suite | Casos | Qué cubre |
|---|---|---|
| `script/oauth-crypto-check.mjs` | 15 | AES-GCM (roundtrip, clave distinta, tamper), longitud de clave, PKCE, cookie de state (tamper/expiración/flags), URL de autorización, canje de código, refresh, error del proveedor sin fuga, revocación, allowlist de endpoint. |
| `script/oauth-permissions-check.mjs` | 20 | Admin conecta / operator y outsider no; endpoint inseguro; aislamiento A↔B; listado sin ciphertext; desconexión solo admin; state de un solo uso y expirado; lease de refresh; `markError`; resolver de extensiones (authMode, write denegado, cruce de org). |
| `script/oauth-discovery-check.mjs` | 14 | Filtro read-only (sin anotación se descarta), exclusión de `action_invoke`/`action_code`, validación de política, decisión de invocación, descubrimiento con Bearer, fallo sin conexión, `requires_approval`. |
| `script/oauth-invocation-check.mjs` | 14 | Refresh con cifrado y confirmación de lease, refresh rechazado (`invalid_grant`), refresh concurrente, endpoint manipulado, desconexión con/sin revocación, guardas de las cuatro rutas. |

---

## 8. Sin verificar y bloqueos reales

1. **Consentimiento real:** no hay cliente OAuth registrado en este entorno ni se
   inició consentimiento. Las rutas están probadas con sesión firmada y fetch
   simulado, no contra DigitalOcean.
2. **Codegen y despliegue Convex:** el schema añade dos tablas y dos campos; no se
   ejecutó `convex dev`/`convex deploy`. Sin codegen, `anyApi.oauth.*` no está
   tipado (funciona, pero conviene generarlo antes de mergear).
3. **Anotaciones reales del catálogo:** no se verificó que el `tools/list` real de
   DigitalOcean incluya `readOnlyHint`. Si no lo incluye, el descubrimiento
   devuelve 422 (`MCP_NO_READ_ONLY_TOOLS`) por diseño fail-closed y habrá que
   decidir una allowlist explícita por proveedor.
4. **Política del endpoint:** el endpoint por defecto de DigitalOcean pide
   aprobación por llamada. La integración lo convierte en `blocked`; para uso
   autónomo hace falta un endpoint con política que permita las tools concretas.
5. **Saldo/prepago:** algunas tools (Exa, web fetch) requieren saldo positivo.
   No se probó ninguna invocación con costo.
6. **`X-Actor-Id`:** no se envía. Con endpoints dedicados por organización no es
   necesario; si se comparte un endpoint entre organizaciones, habría que añadirlo
   y validarlo.
7. **Rotación real de refresh:** probada con simulaciones; falta verificar la
   semántica exacta de DigitalOcean cuando el refresh se usa dos veces (se asume
   un solo uso, como documenta).

---

## 9. Operación

Variables (nombres, sin valores) en `.env.example`:
`OAUTH_TOKEN_ENCRYPTION_KEY`, `DIGITALOCEAN_OAUTH_CLIENT_ID`,
`DIGITALOCEAN_OAUTH_CLIENT_SECRET` (opcional), `DIGITALOCEAN_OAUTH_REDIRECT_URI`
(opcional), `DIGITALOCEAN_OAUTH_SCOPES` (opcional),
`DIGITALOCEAN_OAUTH_ENDPOINT_URL` (opcional).

El **worker** necesita además `OAUTH_TOKEN_ENCRYPTION_KEY` y el secreto de Convex
para descifrar y renovar tokens: es el único proceso, junto con Next, que ve el
token en claro.

Pasos para activarlo (cuando se autorice):
1. Registrar la aplicación OAuth en DigitalOcean con el callback exacto.
2. Configurar las variables en el entorno del Dashboard y del worker.
3. `npx convex dev --once` para generar tipos y desplegar schema/funciones.
4. Conectar desde `/agents/swarmy` → **Conectar cuenta**.
5. **Descubrir herramientas** y asignarlas a un agente desde Extensions.
6. Ejecutar una tool read-only desde Runs y comprobar el resultado.

---

## 10. Siguientes pasos sugeridos

- Verificar el catálogo real y las anotaciones antes de ampliar el filtro.
- Decidir si se crean endpoints por organización vía API (control plane) o se
  mantiene la configuración manual del endpoint.
- Añadir `X-Actor-Id` si se comparten endpoints entre organizaciones.
- Reutilizar el registro para un segundo proveedor y comprobar que solo requiere
  configuración.
