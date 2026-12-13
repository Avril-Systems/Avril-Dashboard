# Validación 2.1 — OAuth Action Gateway

**Rama:** `feat/oauth-action-gateway` @ `13d02ed` (+ correcciones de esta validación).
**Fecha:** 2026-12-13.
**Alcance:** auditar, endurecer la verificación y validar lo existente. **No se añadieron
funcionalidades.** Sin merge y sin producción.
**Decisión (2026-12-13): Opción A** — se conserva `dev:academic-chinchilla-476` con el
esquema desplegado; no se crea otro entorno ni se revierte. Prueba real en
[`OAUTH_LOCAL_TEST_RUNBOOK.md`](./OAUTH_LOCAL_TEST_RUNBOOK.md).

---

## 1. Resumen

| Área | Estado |
|---|---|
| Compatibilidad con `main` | ✅ Aditiva; no cambia contratos existentes |
| Aislamiento entre organizaciones | ✅ Verificado en código, tests y motor real |
| Refresh concurrente | ✅ Lease validado en motor real; una carrera límite documentada |
| Revocación | ✅ Rol antes de revocar; ⚠️ si falla la remota se pierde el token local |
| Dependencias compartidas | ⚠️ Dos riesgos de configuración (endpoint global y misma cuenta DO en dos orgs) |
| Codegen | ✅ `api.oauth` generado; `tsc` de Convex pasa |
| Esquema desplegado | ✅ Validado en `dev:academic-chinchilla-476` (ver §2) |
| Flujo completo real | ⛔ Bloqueado en el consentimiento de DigitalOcean |

---

## 2. Desviación de entorno (importante)

Pediste un entorno Convex **aislado**. Lo intenté con `npx convex dev --local --once`, pero en
CLI 1.32 `--local` no existe como opción: el comando usó la configuración de `.env.local` y
**desplegó en el dev compartido** `dev:academic-chinchilla-476`.

Qué se escribió allí:
- Esquema: tablas `oauthConnections` y `oauthStates` (vacías), más `authMode: 'oauth'` y
  `authProvider` en `extensions`.
- Funciones de `convex/oauth.ts` y el import de `convex/lib/oauthProviders.ts`.

Qué **no** se tocó: producción, datos de negocio, `main`, ni el deployment prod. `.env.local`
quedó intacto (verificado por hash).

Los datos de prueba se crearon y se borraron; ambas tablas están vacías:

```
npx convex data oauthConnections  → "There are no documents in this table."
npx convex data oauthStates       → "There are no documents in this table."
```

El cambio es aditivo y un despliegue posterior desde `main` retira las tablas sin datos. Aun así,
**necesito tu decisión**: dejarlo, revertir el dev a `main` o mover la validación a un proyecto
Convex aparte (§7.1).

---

## 3. Auditoría contra la arquitectura de `main`

**Cambios en contratos existentes:** ninguno incompatible.

| Archivo canónico | Cambio | Compatibilidad |
|---|---|---|
| `convex/extensions.ts` | `authMode` acepta `'oauth'`; nuevo `authProvider` opcional; el resolver añade `authMode`/`authProvider` a la **respuesta** | Aditivo: argumentos y códigos existentes no cambian |
| `convex/lib/extensionPolicy.ts` | valida `oauth`, deniega `write` y hosts ajenos | Las reglas `none`/`api_key` no cambian |
| `convex/schema.ts` | 2 tablas + 2 campos opcionales | Aditivo |
| `app/api/orchestration/extensions/discover` | rama OAuth | La rama `none` conserva comportamiento |
| `script/harness-activity-adapters.mjs` | bearer + `requires_approval` | Solo aplica si `authMode==='oauth'` |
| `src/lib/swarmyServer.ts` | pasa `authProvider` | Aditivo |

**Hallazgo de validación corregido:** `convex/lib/extensionPolicy.ts` importaba
`./oauthProviders.ts` con extensión. Eso pasaba `tsc` raíz y Node, pero **rompía el `tsc` de
Convex** (`TS5097`). Revertido a import sin extensión; los dos tests que lo importaban
(`extensions-policy-check`, `monid-check`) ahora usan el resolver de pruebas y una importación
dinámica. Verificado con `tsc --project convex/tsconfig.json` y con el push real.

**Conclusión:** la implementación es un añadido sobre Extensions; no duplica worker, cola, Runs
ni ejecutores, y no reintroduce el stack S01.

---

## 4. Seguridad y aislamiento

### 4.1 Matriz de aislamiento

| Superficie | Ámbito | Control | Verificado |
|---|---|---|---|
| `oauthConnections` | `(organizationId, provider)` | `requireOrgRole` + índice `by_org_provider` | Motor real + tests |
| `oauthStates` | `organizationId` | hash de un solo uso + consumo atómico | Motor real + tests |
| Lectura de ciphertext | servidor | `serverSecret` (sin rol, por diseño) | Motor real |
| Lectura con rol | organización | admin | Motor real + tests |
| Listado UI | organización | operator | Motor real + tests |
| Descubrimiento | organización | admin antes de la red | Motor real (409 sin conexión) |
| Invocación | actividad → sesión → agente | resolver revalida todo | Tests |
| Token en tránsito | servidor → proveedor | `Authorization` solo a `actions.do-ai.run` | Tests + allowlist |

### 4.2 Renovación concurrente

- `claimOAuthRefreshServer` es una mutación serializada: dos procesos no pueden tener el mismo
  lease vigente.
- El segundo proceso espera y relee (`refresh_in_progress`) hasta 5×500 ms; validado en tests.
- `commitOAuthRefreshServer` exige el mismo `leaseId`; un commit con lease ajeno falla.
- **Motor real:** refresh completo con `fetch` simulado → tokens cifrados persistidos, lease
  liberado, `expiresAt` futuro y `lastRefreshedAt` escrito.

**Carrera límite (baja):** el lease dura 20 s y el timeout del canje 15 s. Si el proveedor tarda
más que el lease, otro proceso puede reclamar y canjear el mismo refresh token (DigitalOcean lo
invalida al usarlo); el segundo recibiría `invalid_grant` y marcaría la conexión en `error`
aunque el primero hubiera tenido éxito. Mitigación recomendada: al recibir `invalid_grant`,
releer la conexión y no marcar error si otro proceso ya guardó un token vigente.

### 4.3 Revocación

- El rol admin se comprueba **antes** de tocar al proveedor (`getOAuthConnectionForAdminServer`);
  un operator no puede disparar una revocación. Verificado en test y en motor real.
- `POST /v1/oauth/revoke` con Bearer; el resultado se reporta como `remoteGrantRevoked` y no se
  asume.
- **Hallazgo (media):** si la revocación remota falla, la fila local **se borra igualmente**. El
  usuario ve `remoteGrantRevoked: false`, pero ya no queda token para reintentar. Recomendación:
  conservar la fila como `revoked`/`revocation_pending` hasta confirmar, o una tarea de reintento.

### 4.4 Hallazgos

| # | Sev. | Hallazgo | Recomendación |
|---|---|---|---|
| F1 | Media | `DIGITALOCEAN_OAUTH_ENDPOINT_URL` es global: si se define, **todas** las organizaciones apuntan al mismo endpoint MCP | Quitarlo o hacerlo por conexión. Con cuentas DO distintas falla cerrado (404/403); con la misma cuenta, comparte datos |
| F2 | Media | Revocación remota fallida + borrado local = imposible reintentar | Ver §4.3 |
| F3 | Media | No hay versión de cifrado en la fila (`encryptedVersion`) | Añadir versión para rotar `OAUTH_TOKEN_ENCRYPTION_KEY` sin romper conexiones |
| F4 | Baja | Una conexión en `status='error'` sigue intentando refresh en cada invocación | Bloquear hasta reconexión o backoff |
| F5 | Baja | En el worker, `OAuthConfigError` no tiene `code` y se reporta como `oauth_unavailable` genérico | Mapear a `oauth_config_missing` |
| F6 | Baja | `isSameOriginRequest` compara `Origin` con el origen de `req.url`. En dev, `localhost` vs `127.0.0.1` dio 403; detrás de proxies con host interno podría rechazar un inicio válido | Comparar con `Host`/`NEXT_PUBLIC_APP_URL` |
| F7 | Info | `getOAuthConnectionServer` entrega ciphertext a cualquier portador del `serverSecret` | Consistente con el modelo actual (el secreto es raíz de confianza) |
| F8 | Info | Si la **misma cuenta de DigitalOcean** se conecta a dos organizaciones de Avril, ambas comparten endpoint y datos del proveedor (no se envía `X-Actor-Id`) | Documentar o exigir cuenta/endpoint distinto por organización |
| F9 | Baja | `status='revoked'` existe en el esquema pero nunca se usa (se borra) | Limpiar o usar en F2 |
| F10 | Baja | El `state` y los tokens comparten la misma clave (con IV aleatorio) | Aceptable; considerar claves derivadas por dominio |

---

## 5. Dependencias compartidas entre organizaciones

| Recurso | ¿Compartido? | Riesgo |
|---|---|---|
| Tokens OAuth | ❌ por organización | Ninguno |
| `endpointUrl` | ⚠️ global si se define `DIGITALOCEAN_OAUTH_ENDPOINT_URL`; `/mcp` por usuario en su defecto | F1/F8 |
| `client_id`/`client_secret` | ✅ global (normal en multi-tenant) | Los tokens son por consentimiento, no por cliente |
| `OAUTH_TOKEN_ENCRYPTION_KEY` | ✅ global | Rotación (F3) |
| `CONVEX_SERVER_SECRET` | ✅ global | Ya era el modelo del proyecto |
| Cifrado en reposo | ✅ Convex guarda solo ciphertext | Ninguno |

**Conclusión:** no hay fuga de credenciales entre organizaciones por diseño. El único vector es
de **configuración**: un endpoint global o una misma cuenta DO reutilizada.

---

## 6. Validación ejecutada

### 6.1 Estática y suites

| Comprobación | Resultado |
|---|---|
| `npm run typecheck` | 0 errores |
| `tsc --noEmit -p convex/tsconfig.json` | 0 errores |
| `npm run build` | OK (4 rutas OAuth compilan) |
| `npm run oauth:check` | 63/63 |
| `extensions:check`, `harness:check`, `mcp:client:check`, `mcp:security:check`, `worker:stats:check`, `marketing:fixture:check`, `prospects:check`, `monid:check` | sin fallos |
| `npx convex codegen --typecheck enable` | OK; `api.oauth` generado |
| Push de esquema/funciones a Convex | OK tras corregir el import |

### 6.2 Motor Convex real (dev, datos de prueba borrados)

| Prueba | Resultado |
|---|---|
| `getOAuthConnectionServer` sin conexión | `null` sin error (índice `by_org_provider` válido) |
| `getOAuthConnectionServer` con secreto incorrecto | `Unauthorized` |
| `registerOAuthStateServer` → `consume` → `consume` | ok → ok → `state_not_found` (un solo uso) |
| `upsert` / `get` / `list` / `claim` / `commit` / `delete` | secuencia completa OK; `list` sin ciphertext |
| Descifrado vía `ConvexHttpClient` | token correcto |
| Refresh con `fetch` simulado | tokens persistidos, lease liberado, expiración futura |
| Limpieza | ambas tablas vacías al terminar |

### 6.3 Runtime Next real (dev, sin llamar a DigitalOcean)

| Ruta | Resultado |
|---|---|
| `GET /start` sin sesión | 401 |
| `GET /start` cross-site | 403 |
| `GET /start` con sesión y mismo origen | 302 a `cloud.digitalocean.com/v1/oauth/authorize` con `client_id`, `redirect_uri`, `scope=action_gateway:execute`, `state`, `code_challenge`, `S256` |
| Cookie de state | `HttpOnly; Secure; SameSite=Lax; Path=/api/oauth/digitalocean; Max-Age=600` |
| `GET /status` con sesión | 200 `{connected:false}` (query real a Convex) |
| `POST /disconnect` sin conexión | 200 `{deleted:false, remoteGrantRevoked:false}` |
| `POST /discover` sin conexión | 409 `OAUTH_NOT_CONNECTED` |
| `GET /status` sin sesión | 401 |

### 6.4 Contrato de DigitalOcean verificado en vivo (sin gasto)

| Prueba | Resultado |
|---|---|
| `/.well-known/oauth-authorization-server` | Endpoints y `code_challenge_methods_supported: ["S256"]` coinciden con el registro |
| `POST /v1/oauth/register` con payload inválido | 400 `invalid_redirect_uri` (endpoint vivo y validador correcto) |
| `POST /v1/oauth/register` con callback localhost | 201; acepta `http://localhost:3000/...` para cliente público |
| `/v1/oauth/token` cuerpo vs query con cliente real y código inválido | Mismo error de grant: **acepta el body form**, compatible con `client.ts` |
| Refresh con cuerpo | Mismo comportamiento |
| Borrado del cliente temporal | 204 (sin residuos) |

No se completó ningún consentimiento ni canje real: solo se validó el contrato y se eliminó el
cliente de prueba.

### 6.5 Pruebas simuladas vs reales

- **Simuladas:** las 63 de `oauth:check` (Convex en memoria, MCP inyectado, `fetch` simulado).
- **Reales:** esquema, funciones Convex, rutas Next y descifrado/refresh contra el dev.
- **Nunca ejecutado contra DigitalOcean:** consentimiento, `tools/list`, `tools/call`, revocación
  remota.

---

## 7. Configuración o intervención humana que necesito

### 7.1 Decisión sobre Convex — resuelta (Opción A)

Se conserva `dev:academic-chinchilla-476` con el esquema OAuth desplegado. No se crea otro
entorno ni se revierte. Las tablas están vacías y el cambio es aditivo.

### 7.2 Aplicación OAuth en DigitalOcean (bloqueante)

En <https://cloud.digitalocean.com/account/api/applications> → *Create OAuth Application*:
- **Callback exacto:** `https://<host-del-dashboard>/api/oauth/digitalocean/callback`
  (o el valor que pongas en `DIGITALOCEAN_OAUTH_REDIRECT_URI`).
- Necesito: `DIGITALOCEAN_OAUTH_CLIENT_ID` y, si es cliente confidencial,
  `DIGITALOCEAN_OAUTH_CLIENT_SECRET`. No los pegues en el chat: configúralos en el entorno.

### 7.3 Variables de entorno

En el proceso del **Dashboard**:
`OAUTH_TOKEN_ENCRYPTION_KEY`, `DIGITALOCEAN_OAUTH_CLIENT_ID`,
`DIGITALOCEAN_OAUTH_CLIENT_SECRET` (opcional), `DIGITALOCEAN_OAUTH_REDIRECT_URI` (recomendado),
`DIGITALOCEAN_OAUTH_ENDPOINT_URL` (recomendado **no** definirlo, por F1).

En el proceso del **worker**: además `SWARMY_CONVEX_URL`, `SWARMY_CONVEX_SERVER_SECRET`,
`SWARMY_TENANT_ID`, `SWARMY_WORKSPACE_ID` y `OAUTH_TOKEN_ENCRYPTION_KEY`.

Clave de cifrado (genérala tú, no la compartas):
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### 7.4 Cuenta y consentimiento

- Una cuenta/equipo de DigitalOcean con **Action Gateway habilitado** (public preview).
- Autorización para conceder el scope `action_gateway:execute` en el consentimiento.
- Idealmente un **endpoint con nombre** y política de solo lectura (permitir `action_search` y
  las tools concretas; denegar escrituras). El endpoint por defecto pide aprobación por llamada y
  la actividad quedará `blocked`.

### 7.5 Datos de prueba en Avril

- Organización de prueba y wallet con rol `admin`/`owner`.
- Sesión firmada de esa wallet (puedo generarla con `DASHBOARD_SESSION_SECRET` si me autorizas a
  suplantarla en dev), o que inicies sesión tú.
- Un agente en una sesión de orquestación para asignar la capacidad.

### 7.6 Autorizaciones

- Ejecutar `next dev` y el worker en local con esas variables.
- Completar el consentimiento en el navegador (solo lo puede hacer una persona).
- Si se usan tools con costo (Exa, web fetch): saldo de prepago y autorización de gasto. Sin eso,
  limitarse a tools gratuitas.

---

## 8. Flujo completo: qué falta

| Paso | Estado | Qué falta |
|---|---|---|
| 1. Conexión | 🟡 Inicio validado (302 + state + cookie + Convex); callback no | Cliente OAuth real + consentimiento en navegador |
| 2. Descubrimiento | 🟡 Guardas validadas (409 sin conexión); `tools/list` real no | Token real y endpoint |
| 3. Asignación al agente | 🟡 Lógica y UI existentes; no ejecutada con la extensión OAuth | Extensión descubierta |
| 4. Ejecución | 🟡 Ruta worker + refresh validados; llamada real no | Worker con env + endpoint |
| 5. Run | 🟡 Cola y Runs existentes; no hay Run OAuth real | Ejecución real |

En cuanto estén §7.2–§7.6, la secuencia es: `next dev` con env → conectar en `/agents/swarmy` →
descubrir → asignar → `npm run harness:worker` → invocar desde el agente → comprobar el Run.

---

## 9. Recomendaciones (no implementadas para no ampliar alcance)

1. Quitar el endpoint global (F1) y resolverlo por conexión.
2. Conservar la fila al fallar la revocación (F2).
3. Añadir `encryptedVersion` (F3).
4. Bloquear reintentos en `status='error'` (F4).
5. Mapear `OAuthConfigError` a un código propio (F5).
6. Endurecer `isSameOriginRequest` (F6).
7. Documentar que reutilizar la misma cuenta DO en dos organizaciones comparte datos (F8).
