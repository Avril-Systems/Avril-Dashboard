# DigitalOcean OAuth — cierre local para revisión

Fecha: 12 de diciembre de 2026.
Estado: **núcleo OAuth local preparado para revisión; no conectado a DigitalOcean ni desplegado**. La ejecución MCP desde Extensions está **BLOQUEADA** por falta de un ejecutor seguro en la arquitectura actual de `origin/main`.

## Arquitectura de esta etapa

Esta etapa implementa únicamente conexión OAuth del propietario, almacenamiento de ciphertext y consulta booleana de estado. No habilita llamadas a Firecrawl ni extiende el catálogo de herramientas.

- Inicio: `GET /api/auth/digitalocean/start` exige la autorización de operador mediante `guardRequest` y una sesión de wallet firmada. Se deriva el propietario de `readSession(req).address`, normalizado a minúsculas; no se acepta desde parámetros del navegador.
- Protección OAuth: se crea Authorization Code + PKCE S256, el state cifrado queda en cookie HttpOnly/Secure/SameSite=Lax y el servidor registra su hash con expiración. El callback valida propietario, state, expiración y consume el state en una mutation atómica antes del intercambio.
- Token: el servidor intercambia el código sin `client_secret`, cifra access/refresh token con AES-256-GCM y persiste solo IV, tag, ciphertext, endpoint, scope, expiración y metadatos del lease.
- Refresh: el lease se reclama y confirma en mutations atómicas; se requiere el mismo ID/expiración vigente y se rechaza el lease vencido.
- Estado: `GET /api/auth/digitalocean/status` devuelve solo `{ connected: boolean }` para el wallet de la sesión actual. Respuestas sensibles llevan `Cache-Control: no-store` y `Referrer-Policy: no-referrer`.
- Interfaz: la página Swarmy existente permite iniciar la conexión y consulta el estado. No ofrece ejecución de herramientas.

## Identidad y permisos

El propietario OAuth es el wallet de la sesión firmada que inició la conexión. `actorAddress` es el actor autenticado por el runtime de Extensions y `organizationId` es el ámbito organizacional; no son identidades intercambiables.

En esta etapa, las consultas de estado y credenciales se limitan al wallet propietario. No existe una concesión de token a una organización, ni mecanismo para que otro actor use esa conexión. Para la futura etapa Extensions se requiere una concesión explícita que relacione propietario y organización, junto con autorización Convex del actor para esa organización y capacidad. Sin ese vínculo, no se utiliza el token.

`guardRequest` valida operador y rate limit; `readSession` es la fuente del propietario. Las funciones Convex internas validan argumentos, propietario, endpoint fijo y secreto de servidor. Las acciones expuestas exigen `CONVEX_SERVER_SECRET` (o el nombre alternativo que lee `getSwarmyConfig`) y no devuelven tokens en claro. Los states expirados se borran cuando llega un callback que los consume; todavía no hay tarea de limpieza para flujos abandonados, por lo que queda pendiente una política de retención antes de operación prolongada.

## Configuración necesaria

Nombres de variables, sin valores:

- `DIGITALOCEAN_OAUTH_CLIENT_ID`
- `DIGITALOCEAN_OAUTH_REDIRECT_URI`
- `SWARMY_OAUTH_TOKEN_ENCRYPTION_KEY` — clave dedicada de 256 bits en Base64 URL-safe; no reutilizar `DASHBOARD_SESSION_SECRET`.
- Configuración Convex leída por `getSwarmyConfig`: `SWARMY_CONVEX_URL`, `CONVEX_URL` o `NEXT_PUBLIC_CONVEX_URL`; `SWARMY_CONVEX_SERVER_SECRET` o `CONVEX_SERVER_SECRET`; además `SWARMY_TENANT_ID` y `SWARMY_WORKSPACE_ID`.
- La protección de operador usa la configuración existente de Swarmy, como `SWARMY_OPERATOR_WALLETS` o el token de Dashboard. En todo caso, las rutas OAuth exigen además una sesión de wallet para fijar al propietario.

No se configuraron variables ni se reutilizó ninguna clave previa. No se registró cliente ni se inició consentimiento.

## Esquema Convex y persistencia

Se añadieron al final de `convex/schema.ts`, sin reemplazar ni editar tablas existentes:

- `digitalOceanOAuthTokens`, con índice `by_owner_endpoint` sobre `owner, endpoint`. Contiene ciphertext AES-GCM y metadatos de expiración/lease; no almacena tokens en claro.
- `digitalOceanOAuthStates`, con índice `by_state_hash` sobre `stateHash`. El state es de un solo uso y se elimina atómicamente al consumirse.

El código de almacenamiento usa `ConvexHttpClient` server-side, `anyApi` y `getSwarmyConfig`. Las funciones Convex OAuth están en `convex/digitalOceanOAuth.ts`; las mutations/queries internas no son invocables desde el navegador. No se ejecutó codegen: el CLI exige `CONVEX_DEPLOYMENT` incluso con `--dry-run`; no se configuró deployment ni se ejecutó `convex dev`.

## Runtime MCP / Extensions

**Implementación local propuesta; operatividad BLOQUEADA hasta decisión y validación del ingeniero.** El código de este worktree conecta la ruta de descubrimiento con OAuth server-side y el worker con el ejecutor MCP existente. La primera integración queda limitada al endpoint fijo del Action Gateway y a `firecrawl_get_parse_formats`, con argumentos vacíos. El descubrimiento solo registra esa herramienta si fue devuelta realmente por `tools/list`; su asignación al agente sigue siendo explícita.

El actor de la invocación se copia desde la sesión firmada al input de la actividad y se revalida en el worker contra la actividad activa, la organización, la sesión, el agente, la extensión, la herramienta, el rol vigente y la asignación. El token OAuth se obtiene/refresca únicamente en el servidor y se usa en los headers MCP. El resultado y errores contienen metadatos de ejecución, sin credenciales.

### Decisiones pendientes del ingeniero

- **Regla `actorAddress = propietario OAuth`: decisión pendiente.** El código propuesto la aplica estrictamente y rechaza a un actor distinto del wallet propietario.
- **Ausencia de concesión propietario–organización: decisión pendiente.** No hay tabla o mecanismo que otorgue el uso del token personal a una organización. Por tanto, la pertenencia a la organización no concede acceso al token de otra persona; esta propuesta solo permite continuar cuando el actor autenticado coincide con el propietario.
- Debe confirmarse si este modelo personal es el esperado o si se requiere una concesión explícita, con su modelo de datos y revocación, antes de integrar/desplegar.

### Desconexión

La operación server-side elimina el ciphertext del propietario y, al eliminar la fila, sus campos de lease de refresh. **No revoca el consentimiento ni el grant remoto de DigitalOcean.** La respuesta de desconexión declara `remoteGrantRevoked: false`; no se afirma que la revocación remota se haya realizado.

### Archivos compartidos modificados y riesgo

- `convex/extensions.ts`: añade validación de argumentos vacíos para el endpoint fijo y una consulta de resolución que revalida la actividad, actor, rol, sesión, agente y asignación. Los demás paths de encolado conservan su comportamiento; los consumidores de `resolveExtensionInvocationServer` deben enviar los nuevos campos de actividad/actor.
- `convex/lib/extensionPolicy.ts`: añade una regla especial para endpoint/herramienta DigitalOcean. Las reglas de otras extensiones no cambian; `script/extensions-policy-check.mjs` cubre la política general existente.
- `app/api/orchestration/extensions/discover/route.ts`: añade la rama OAuth y fija endpoint/herramienta para DigitalOcean. Para otros MCP conserva descubrimiento sin credenciales; ahora aplica `guardRequest` antes de descubrir y devuelve errores genéricos con menos detalle, cambios de comportamiento de la ruta que deben revisarse por los consumidores existentes. No hay una prueba de ruta de discovery preexistente en `main`.
- `script/harness-activity-adapters.mjs`: agrega la rama del endpoint DigitalOcean antes del flujo MCP genérico; las otras actividades/adaptadores no cambian. El e2e existente `script/extensions-e2e-check.mjs` cubre el worker, pero requiere Convex y MCP reales.
- `script/harness-worker.mjs`: persiste metadatos sanitizados cuando recibe el error tipado DigitalOcean; los errores de otras actividades conservan su manejo previo. `script/worker-reactive-check.mjs` cubre el ciclo del worker contra un deployment dev real.
- `src/lib/swarmyServer.ts`: amplía el helper resolver para enviar tenant, actividad y actor. No cambia el enqueue ni otras APIs; los llamadores de ese helper deben satisfacer la nueva firma.

No se modificaron `sharedMcpToolExecutor.ts` ni `swarmyExtensions.ts`.

## Archivos incorporados

- `src/lib/digitalOceanOAuth.ts`
- `src/lib/digitalOceanOAuthStore.ts`
- `convex/digitalOceanOAuth.ts`
- `convex/lib/digitalOceanOAuthLease.ts`
- `convex/schema.ts` (solo dos tablas nuevas)
- `app/api/auth/digitalocean/start/route.ts`
- `app/api/auth/digitalocean/callback/route.ts`
- `app/api/auth/digitalocean/status/route.ts`
- `app/(app)/agents/swarmy/page.tsx` (adición puntual de estado/conexión)
- `script/digitalocean-oauth-tests.mjs`
- `script/digitalocean-oauth-route-tests.mjs`

## Pruebas locales y límites

Las dos suites OAuth simulan fetch y Convex; no hacen llamadas reales al proveedor ni al deployment. Incluyen PKCE/state, intercambio de código, cifrado, persistencia simulada, leases y refresh concurrente, consumo concurrente/reutilización de state, protección de rutas, propietario distinto, permisos y ausencia de secretos en respuestas/logs.

Resultados finales:

- `npm ci`: **PASS**, instaló 912 paquetes desde `package-lock.json`; `package.json` y `package-lock.json` no cambiaron. npm reportó 55 vulnerabilidades en el árbol instalado (13 moderadas, 40 altas, 2 críticas) y avisos de scripts de instalación no permitidos para seis paquetes. No se ejecutó `npm audit fix`.
- Pruebas OAuth (`node --test script/digitalocean-oauth-tests.mjs script/digitalocean-oauth-route-tests.mjs`): **23 PASS**, 0 FAIL. Node advierte que estos módulos ESM no declaran `type: module`; las pruebas pasan.
- Typecheck general (`npm run typecheck -- --incremental false`): **PASS** en la revisión de integración local. `src/lib/mcpSecurity.ts` no fue modificado. La auditoría anterior había observado allí un `TS2345` preexistente en la rama base; en el checkout actual el typecheck/build terminaron correctamente, por lo que no se ocultó ni se corrigió ese archivo.
- Typecheck Convex (`tsc --noEmit --incremental false --project convex/tsconfig.json`): **PASS**.
- Build (`npm run build`): **PASS**. Next reportó advertencias existentes de ESLint/hooks y `caniuse-lite` desactualizado.
- `git diff --check` y revisión de whitespace de archivos nuevos: **PASS**.
- Convex codegen (`convex codegen --dry-run --typecheck disable`): **BLOQUEADO**, error exacto: `No CONVEX_DEPLOYMENT set`. No se configuró deployment, no se ejecutó `convex dev` y no se inventaron tipos. No hay una validación offline segura disponible mediante el CLI instalado.
- Staging, consentimiento, intercambio real y llamada a Firecrawl: **NO VERIFICADOS**.

## Validación local de la propuesta Extensions

- Pruebas de OAuth, rutas, descubrimiento simulado, política, resolver Convex, cola y worker MCP simulado: **PASS** (resultados actuales reportados en la revisión: 36 casos de integración/OAuth y 32 casos de política/cliente MCP; sin llamadas externas).
- Prueba existente de política de `main` (`npm run extensions:check` / `script/extensions-policy-check.mjs`): **PASS**.
- La prueba existente `script/extensions-e2e-check.mjs` usa Convex y MCP reales; `script/worker-reactive-check.mjs` usa el deployment dev y crea/ejecuta actividades. Se dejan **BLOQUEADAS/NO EJECUTADAS** en esta revisión porque requieren llamadas externas y escrituras.
- Descubrimiento HTTP simulado confirma que el token provisto solo por el store server-side se usa en MCP y no aparece en la respuesta. La mutation real de enqueue, ejecutada con DB simulada, confirma que bearer no se guarda en actividad ni evento. El resultado/`runResult` del helper y errores tipados se comprueban sin credenciales; no se verifica persistencia en un Runs de Convex desplegado.

La integración operativa no queda aprobada: falta la decisión del ingeniero sobre el modelo de propietario/concesión, Convex codegen está **BLOQUEADO**, y no hay una invocación desde agente ni registro de Runs verificados contra staging/Gateway reales.
