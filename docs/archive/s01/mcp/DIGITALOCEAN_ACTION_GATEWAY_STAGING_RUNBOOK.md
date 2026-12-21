Estado de aceptación al 11 de diciembre de 2026: [matriz final B2B / Action Gateway](./B2B_ACTION_GATEWAY_CLOSEOUT.md#matriz-final-de-criterios).
# DigitalOcean Action Gateway — runbook de validación en staging

Estado: **PREPARADO, NO EJECUTADO**. Fecha: 2026-12-11.

Este procedimiento valida Swarmy contra el Gateway existente. No crea otro Gateway ni cambia el endpoint. El ingeniero autorizó usar el Preview existente `https://avril-dashboard-git-feat-s01-mcp-avril-systems-projects.vercel.app`; el proyecto y equipo Vercel que poseen ese hostname todavía requieren confirmación desde una sesión con acceso. El vínculo Vercel local de este checkout es `avril-dashboard-s01-test`, el proyecto independiente de la cuenta personal; no usar ese vínculo para configurar secretos ni desplegar. El callback correspondiente al Preview autorizado es `https://avril-dashboard-git-feat-s01-mcp-avril-systems-projects.vercel.app/api/auth/digitalocean/callback`. La raíz del Preview ha respondido con protección SSO; por ello, la autorización del hostname no equivale a validar dentro de la aplicación el login, la configuración o el deployment Convex.

## Límites de la prueba

- Endpoint permitido: `https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748`.
- Recurso OAuth: `https://actions.do-ai.run`.
- Actor esperado: `Avrilsy`.
- Scope solicitado: `read`.
- Única herramienta autorizada: `firecrawl_get_parse_formats` (Get Parse Formats), argumentos `{}`.
- No usar credenciales privadas de Codex ni copiar cookies/sesiones de otra aplicación.
- No probar herramientas de escritura. No incluir tokens, códigos, cookies, claves ni datos privados en capturas, Runs o documentación.

## Bloqueos antes de iniciar

- [x] Confirmar con el ingeniero que se usará el hostname Preview existente. El nombre de su proyecto y equipo Vercel aún requiere comprobación; no usar el vínculo local `avril-dashboard-s01-test`.
- [ ] Con acceso SSO, confirmar que el Preview sirve la revisión y Dashboard esperados; la respuesta observada sin sesión es la protección SSO de Vercel.
- [x] Preparar la URL exacta de callback para registrar: `https://avril-dashboard-git-feat-s01-mcp-avril-systems-projects.vercel.app/api/auth/digitalocean/callback`.
- [ ] Verificar en DigitalOcean que el cliente autorizado acepta exactamente esa URL de callback.
- [ ] Obtener autorización explícita para registrar el cliente OAuth, completar consentimiento y operar en el deployment de staging.
- [ ] Validar/generar el código Convex para `next-ox-775` y desplegar schema/funciones solo cuando el ingeniero autorice esa operación. No ejecutar `convex dev` ni `convex deploy` como parte de la preparación local.
- [ ] Resolver o aceptar explícitamente el bloqueo de retención de states expirados documentado en [`B2B_ACTION_GATEWAY_CLOSEOUT.md`](./B2B_ACTION_GATEWAY_CLOSEOUT.md). La limpieza todavía no está implementada.
- [ ] Confirmar con el administrador del hosting/APM que los query strings de callback con `code` quedan excluidos o redactados en access logs, proxy, tracing y alertas.

## Estado de Dynamic Client Registration (2026-12-11)

- Client ID previo: **NO LOCALIZADO** en archivos versionados/no versionados ni en el historial Git revisado; la variable `DIGITALOCEAN_OAUTH_CLIENT_ID` está ausente de `.env.local`. Esto no comprueba los valores remotos de Vercel.
- `registration_access_token` y `registration_client_uri`: **NO LOCALIZADOS** en los archivos ni en el historial Git revisado.
- Callback: la ruta `/api/auth/digitalocean/callback` está implementada y el código valida HTTPS y esa ruta. El hostname se toma de `DIGITALOCEAN_OAUTH_REDIRECT_URI`, ausente de `.env.local`; el callback exacto configurado en Preview es **NO VERIFICABLE**.
- URI prevista, que debe configurarse únicamente en el Preview Avril confirmado: `https://avril-dashboard-git-feat-s01-mcp-avril-systems-projects.vercel.app/api/auth/digitalocean/callback`.
- Registro previo en DigitalOcean: **INDETERMINADO**. La ausencia de referencias locales no descarta un cliente registrado remotamente. La sesión de Vercel CLI no permitió consultar el proyecto ni sus variables.
- POST de registro: **NO ENVIADO**. No se inició consentimiento OAuth.
- Clasificación de DCR: **BLOQUEADO** hasta que la persona propietaria de la cuenta descarte o identifique un registro anterior y autorice crear uno solo. No reintentar el POST para resolver la incertidumbre.

`.env.example` deja las variables OAuth sin valor. Incluye la URI prevista como comentario y advierte que debe configurarse solo en el proyecto Preview correcto; no copiarla a una sesión local que se origine desde otro hostname. No reutilizar la clave de cifrado expuesta anteriormente. Al desbloquearse, se requiere una clave nueva dedicada de 32 bytes, codificada Base64url sin padding (43 caracteres).

## Configuración requerida (nombres, nunca valores en evidencia)

En el servidor Next.js de staging:

- `DIGITALOCEAN_OAUTH_CLIENT_ID`
- `DIGITALOCEAN_OAUTH_REDIRECT_URI` = `https://avril-dashboard-git-feat-s01-mcp-avril-systems-projects.vercel.app/api/auth/digitalocean/callback`
- `SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY` = clave dedicada de 256 bits en el formato requerido por la implementación; no reutilizar `DASHBOARD_SESSION_SECRET`.
- `SWARMY_CONVEX_URL` y `SWARMY_CONVEX_SERVER_SECRET` (o los fallbacks server-side documentados por Swarmy).
- `SWARMY_OPERATOR_WALLETS` con la wallet del operador de prueba autorizada.

En el deployment Convex de staging, configurar `CONVEX_SERVER_SECRET` conforme al mecanismo server-side existente. El `client_id` es identificador público; no configurar ni asumir `client_secret`. No registrar ni adjuntar los valores de estas variables al reporte.

La persistencia OAuth actual identifica la conexión por wallet propietaria y endpoint; no guarda `tenantId` ni `workspaceId` en la fila de tokens. En staging, el Dashboard se configura para un tenant/workspace autorizado y la autorización de extensión y Runs usa esos valores. No reutilizar esta configuración como aislamiento OAuth multi-tenant: antes de habilitar múltiples tenants/workspaces se debe añadir y validar el vínculo de propietario, tenant y workspace en schema, almacenamiento y autorización.

## Ejecución una vez despejados los bloqueos

### 1. Preparación y controles

1. Registrar responsable, fecha/hora UTC, hostname confirmado, versión/revisión desplegada y deployment Convex autorizado. No registrar valores de configuración secretos.
2. Desde el Dashboard, iniciar el flujo como operador de staging autorizado.
3. Confirmar que `/api/auth/digitalocean/start` rechaza origen cruzado y sesión no operadora; las respuestas llevan `Cache-Control: no-store` y `Referrer-Policy: no-referrer`.
4. Confirmar redirect a DigitalOcean con `response_type=code`, scope `read`, resource correcto y PKCE `S256`; la cookie de state debe tener `HttpOnly`, `Secure`, `SameSite=Lax`, path limitado y duración de 10 minutos.
5. Completar el consentimiento solo con aprobación explícita. No copiar URL de autorización ni callback con query string en tickets/capturas.

### 2. Callback y persistencia

1. Confirmar callback exitoso hacia `/agents/swarmy` sin que el body, `Location`, consola del navegador ni mensaje UI expongan el code o tokens.
2. Confirmar en almacenamiento autorizado solo la presencia de registro, propietario, endpoint, scope, expiración y ciphertext/nonce/tag; no exportar ciphertext o datos de la fila al reporte salvo necesidad operativa autorizada.
3. Confirmar propietario igual a la wallet de la sesión que inició el flujo y endpoint exactamente igual al permitido.
4. Confirmar la política de logs: inspeccionar access logs/proxy/APM con filtros aprobados y comprobar que no conservan query strings sensibles. Guardar solo el resultado de la revisión, no las URLs crudas.

### 3. Lectura autorizada y Runs

1. Confirmar que la extensión del catálogo de ese tenant/workspace apunta al endpoint permitido, está habilitada para el agente de prueba y permite solo `firecrawl_get_parse_formats`.
2. Invocar por el flujo normal de Extensions/Swarmy con argumentos `{}` y un `runId` de prueba identificable.
3. Validar respuesta MCP exitosa, formatos devueltos y evento `tool.call.completed` en Runs. El Run no debe incluir access token, refresh token, authorization code, cookie, clave ni headers de autenticación.
4. Verificar `X-Actor-Id: Avrilsy` mediante telemetría aprobada que no registre el valor de `Authorization`; no añadir el bearer token a logs para depurar.

### 4. Rechazos y replay

Ejecutar con cuentas/fixtures autorizadas y guardar solo status/código de error, request ID y hora:

- Sin sesión: esperar 401.
- Sesión autenticada sin permiso de operador: esperar 403.
- Operador que no es el propietario del flujo OAuth: callback rechazado; no intercambia el code ni recibe credenciales.
- State incorrecto, expirado o ya consumido: callback rechazado; no se almacena token.
- Dos callbacks concurrentes con el mismo state: como máximo uno continúa al intercambio.
- Extensión deshabilitada/no asignada, herramienta distinta o endpoint distinto: rechazo sin llamada al MCP.

No crear usuarios reales sin autorización. Si no existe una identidad de prueba no autorizada aprobada, marcar esa fila **BLOQUEADO**, no PASS.

### 5. Refresh

1. Probar refresh solo con la sesión OAuth aprobada y una estrategia que no fuerce expiración manual en datos reales.
2. Lanzar dos invocaciones concurrentes bajo el procedimiento de prueba aprobado; confirmar un solo lease vigente, commit atómico de ciphertext/expiración y conservación del refresh token rotado.
3. Inyectar timeout/error únicamente en un test/sandbox autorizado; verificar que se libera el lease o se recupera al expirar y que un commit tardío no sobrescribe credenciales recientes.
4. No reportar tokens ni cuerpos del endpoint OAuth.

## Evidencia y matriz de cierre

Guardar en el repositorio solo evidencia saneada: hostname confirmado, revisión desplegada, fecha/hora, status HTTP, códigos de resultado, `runId`/request ID si no son sensibles, conteos de resultados y capturas sin query strings. El commit/link de entrega se agrega únicamente después de que el equipo autorice el commit.

| Criterio | Estado | Evidencia saneada / bloqueo |
|---|---|---|
| Preview de staging y callback | PARCIAL | El ingeniero autorizó el Preview existente y el callback está definido; la validación de la aplicación requiere acceso SSO y la aceptación final del callback en DigitalOcean. |
| Vínculo de conexión OAuth a tenant/workspace | BLOQUEADO para multi-tenant | La fila de token se indexa por wallet propietaria y endpoint; tenant/workspace se aplican al catálogo y Runs desde configuración del servidor. El alcance de staging debe permanecer en el tenant/workspace autorizado único hasta diseñar y desplegar el vínculo explícito. |
| Dynamic Client Registration y consentimiento OAuth | **BLOQUEADO** | No se localizó Client ID ni token de gestión; no puede descartarse registro previo en DigitalOcean. El callback del Preview no pudo verificarse en la configuración remota. No se envió POST ni se inició consentimiento. |
| Callback, state/PKCE y persistencia cifrada | BLOQUEADO | Solo existe validación local; falta staging. |
| Lectura `firecrawl_get_parse_formats` vía Swarmy | BLOQUEADO | La prueba directa desde Codex no sustituye la integración del runtime. |
| Rechazo de usuario autenticado sin permisos | BLOQUEADO | Requiere identidad de prueba autorizada y resultado del Gateway/runtime. |
| Replay/concurrencia de state y refresh | BLOQUEADO | Pruebas locales existentes; falta validación en Convex/runtime staging. |
| Ausencia de datos sensibles en logs de hosting/APM | BLOQUEADO | Falta revisión de configuración/evidencia del proveedor. |
| Limpieza de states expirados | BLOQUEADO | Requiere índice/código Convex, pruebas y despliegue autorizado. |

## Comprobaciones locales reproducibles (sin credenciales ni servicios)

Desde la raíz del repositorio:

```powershell
node --test script/digitalocean-oauth-tests.mjs script/mcp-client-tests.mjs script/shared-mcp-tool-executor-tests.mjs script/digitalocean-oauth-route-tests.mjs
npm run typecheck
.\node_modules\.bin\tsc.cmd -p convex/tsconfig.json --noEmit
git diff --check
```

Estas comprobaciones no registran el cliente ni demuestran OAuth funcional en staging. No ejecutar `convex dev`, `convex deploy` ni llamadas de proveedor como parte de esta lista local.
