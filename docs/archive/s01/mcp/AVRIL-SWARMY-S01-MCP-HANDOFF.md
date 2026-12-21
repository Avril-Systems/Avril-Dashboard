# S01 MCP handoff: You.com Free, Runs y Google Calendar

Fecha de inspección: 1 de diciembre de 2026. Rama de trabajo: `feat/s01-mcp`.

## Estado y evidencia

- El objetivo de S01 es habilitar una extensión para un agente, invocarla desde el chat y consultar su resultado en Runs; véase [AVRIL-SWARMY-S01.md](./AVRIL-SWARMY-S01.md).
- Esta rama contiene el cliente MCP común (`src/lib/mcpClient.ts`), el adaptador de búsqueda (`src/lib/sharedMcpExecutor.ts`) y el ejecutor con allowlists (`src/lib/sharedMcpToolExecutor.ts`). El endpoint Free configurado es `https://api.you.com/mcp/free`; no se usa `?profile=free` ni el endpoint del plugin con OAuth.
- La evidencia de ejecución real disponible es una búsqueda que devolvió `rate_limited` con HTTP 200. No se reintentó. No hay evidencia de una búsqueda real exitosa desde chat ni de que el resultado haya aparecido en Runs.
- Las pruebas MCP locales usan `fetch` simulado. Demuestran inicialización y notificación, descubrimiento, invocación, reutilización de sesión, rechazos, clasificación de errores, protección de redirecciones y saneamiento; no demuestran disponibilidad actual de You.com.
- You.com Free no requiere API key en el cliente MCP. `executeMcpTool` rechaza un `apiKey` definido. La configuración no debe guardar una clave para ese proveedor.
- La lista de herramientas observada previamente fue `you-search`, `you-extract` y `you-discover`. El ejecutor requiere un `inputSchema` utilizable y `readOnlyHint === true` para herramientas genéricas. Para `you-search` envía `query`, `count: 3` y `extraction: 'none'`; valida el esquema descubierto y compacta la salida.
- El plugin convencional de You.com en `/mcp` devolvió 401 y requiere OAuth; no es el endpoint Free ni se considera un flujo solucionado.

## Estado de coordinación

La referencia local `refs/remotes/alejandro/feat/s01-backend` apunta a `1588b73`. Solo se inspeccionó la referencia existente; no se hizo fetch. Contiene `registerSharedMcpExecutor`, `invoke_extension`, autorización server-side y persistencia de eventos, pero no importa ni registra `executeMcpTool`, mantiene una ruta MCP alternativa para You.com y resuelve `effectiveCredentialRef` a `resolvedSecret` antes de la ejecución. No contiene el dispatcher y la guardia que se entregaron a Alejandro mediante `swarmyExtensions-s01.patch`; la referencia disponible no acredita que ese parche se haya incorporado.

Las referencias visibles `origin/feat/s01-dashboard` y `origin/feat/swarmy-s01` siguen en el commit de documentación `cf6d06c`; no hay una rama remota/local de Kevin con cambios de dashboard S01 en las referencias inspeccionadas. La UI actual de Agent Office/Runs no muestra un flujo de catálogo y activación de extensiones. Estas referencias podrían estar desactualizadas porque no se hizo fetch.

No se contactó a Alejandro ni a Kevin. Contratos por confirmar:

### Alejandro — runtime y Runs

1. Punto de registro server-only del ejecutor compartido y propiedad del registro durante el arranque del runtime.
2. Dispatcher: mapear el ID local `you_search` al nombre remoto `you-search`; pasar `https://api.you.com/mcp/free` y el objeto de argumentos; ejecutar You Free solo mediante el cliente común. Las demás extensiones deben conservar su ruta existente.
3. Guardar y comprobar la asignación `credentialRef` antes de leer o resolver un secreto. Para You Free, una referencia presente debe producir un rechazo `BLOCKED`, nunca enviarse como `apiKey`.
4. Sin fallback silencioso para You Free si el ejecutor común no está registrado.
5. Confirmar que `McpToolExecutor` es `{ endpointUrl, toolName, arguments, apiKey? } => Promise<{ httpStatus?, result }>` y que el runtime acepta `executeMcpTool` sin adaptar el contrato.
6. Contrato de Runs recomendado: evento de inicio con `runId`, extensión/herramienta y `requestId`; éxito `tool.call.completed` con `httpStatus`, `responseHash`, `isMock: false`, `sandbox` y `credentialRef` simbólico (`NONE` para Free); fallo `error.reported` con `status: FAILED`, `errorKind`, `httpStatus` si existe, `errorSource` y `rpcCode` si existe. Rechazos previos a ejecución: `error.reported` con `status: BLOCKED` y código estable. Nunca registrar argumentos sensibles, secretos, tokens ni cabeceras.
7. `ingestEvent` exige campos para `tool.call.completed`; el payload de `error.reported` es actualmente `v.any`. La unión de eventos inspeccionada no contiene `tool.call.started`. Acordar si se añade un evento de inicio o si la trazabilidad de inicio queda representada de otra forma; no inventar un contrato en esta rama.
8. Confirmar que el `runId` creado en el chat (en el backend inspeccionado, `run_chat_${context.sessionId}` por defecto) es el mismo que se envía a `invokeExtensionCapability` y a cada evento.

### Kevin — configuración visible y habilitación por agente

1. La referencia de Alejandro ya expone `GET /api/orchestration/swarmy/extensions?agentKey=...`; su respuesta incluye `extensionId`, `name`, `description`, `type`, `harnessOrigin`, `codeUrl`, `endpointUrl`, `config`, `tools`, `hasCredentialRef` (booleano), `assigned`, `enabled`, `allowedTools` y `updatedAt`. Kevin debe confirmar que esta forma sirve a la UI y renderizar solo la configuración no secreta.
2. La referencia también expone `POST /api/orchestration/swarmy/extensions` con `{ action: 'toggle', agentKey, extensionId, enabled }`. La acción debe llamar al backend, refrescar estado desde el servidor y nunca tratarse como autorización por sí sola.
3. Mostrar You.com Free como lectura, sin campo de API key. Una referencia de credencial configurada para Free debe mostrarse como incompatibilidad de configuración, sin revelar su valor.
4. Confirmar cómo se presentan resultados y fallos de `invoke_extension` en el chat, y qué campos de eventos se renderizan en Runs (`runId`, herramienta, status, errorKind, HTTP, origen JSON-RPC y código RPC).
5. Acordar la forma de indicar errores de configuración: endpoint no permitido, herramienta ausente/no autorizada, esquema inválido, credencial no soportada y rate limit.

## Contratos MCP locales revisados

- `YOU_MCP_FREE_ENDPOINT` es `https://api.you.com/mcp/free`.
- `McpToolExecutor` local coincide estructuralmente con el tipo de la referencia de Alejandro: entrada `endpointUrl`, `toolName`, `arguments`, `apiKey?`; salida `httpStatus?`, `result`.
- El ejecutor permite únicamente el endpoint Free y las herramientas `you-search`, `you-extract`, `you-discover`; impide credenciales, limita resultados y sanea los campos de salida.
- Los errores conservan origen controlado (`http_error`, `jsonrpc_error`, `tool_isError`), `httpStatus` de la etapa que falló y `rpcCode` numérico cuando exista. Los mensajes públicos son genéricos.
- `src/types/server-only.d.ts` solo declara el marcador para TypeScript. La importación de ejecución `import 'server-only'` se mantiene para que Next aplique su alias/error de compilación.

## Google Calendar: preparación MCP de solo lectura

### Estado de lo investigado y lo implementado

**Investigado:** Google ofrece un servidor MCP remoto oficial de Calendar en `https://calendarmcp.googleapis.com/mcp/v1` (y `/mcp/v1self`). Usa Streamable HTTP y OAuth 2.0 delegado. El catálogo documentado contiene herramientas de lectura y de escritura. El endpoint principal está recomendado cuando el host soporta MCP form elicitation; `/mcp/v1self` es la alternativa documentada para clientes sin esa capacidad. Google documenta `list_events` como herramienta para consultar eventos y el listado de herramientas mediante `tools/list`. [Guía del servidor MCP Calendar](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server), [referencia MCP](https://developers.google.com/workspace/calendar/api/v3/reference/mcp).

**No implementado:** no se creó cliente OAuth, no se conectó una cuenta, no se llamó al servidor, no se alteraron ejecutores, contratos de eventos, configuración de agente ni UI. No hay pruebas ejecutables de Calendar en esta rama; abajo queda la especificación de pruebas simuladas.

### Operaciones y contrato de lectura propuesto

La primera versión debe permitir explícitamente solo estas herramientas de lectura:

| Herramienta MCP | Uso | Argumentos permitidos propuestos | Scope mínimo |
| --- | --- | --- | --- |
| `list_events` | Listar próximos eventos o eventos dentro de un intervalo. | `calendarId` opcional (default `primary`), `startTime`, `endTime`, `timeZone` solo si el usuario indica zona, `pageSize` con máximo local bajo (p. ej. 10), y `pageToken` solo para paginación controlada. | `https://www.googleapis.com/auth/calendar.events.readonly` |
| `get_event` | Leer un evento conocido. | `calendarId` (default `primary`) y `eventId`, ambos validados; respuesta con campos mínimos. | `https://www.googleapis.com/auth/calendar.events.readonly` es suficiente para el método Calendar API `events.get`; confirmar que el MCP remoto lo acepta en su flujo OAuth. |
| `list_calendars` | Solo si el producto necesita que la persona elija o enumere calendarios. | `pageSize` acotado y token de página validado. | Añadir `https://www.googleapis.com/auth/calendar.calendarlist.readonly` |
| `search_events` | Búsqueda textual en eventos, solo si el producto la aprueba. | Texto y límites de fecha/página acotados; salida mínima. | `https://www.googleapis.com/auth/calendar.events.readonly`; confirmar enforcement del MCP remoto. |

La referencia MCP indica que `list_events` acepta `startTime`/`endTime` ISO 8601, calendario por defecto `primary`, y tamaño máximo de página 250 (recomienda 10). Para un intervalo explícito deben enviarse límites válidos y ordenados; cuando no hay intervalo, no inventar restricciones temporales en nombre del usuario. La salida debe ser una proyección mínima (título, inicio/fin y, si resulta necesario, enlace) y limitar cantidad/paginación. No persistir ni mostrar en Runs descripciones, asistentes, ubicaciones, conferencias, adjuntos o texto libre salvo aprobación explícita de producto. [Esquema MCP `list_events`](https://developers.google.com/workspace/calendar/api/v3/reference/mcp/tools_list/list_events).

#### Allowlist server-side obligatoria

El dispatcher debe validar el proveedor/endpoint de Calendar y permitir únicamente `list_events` y `get_event`. `list_calendars` y `search_events` son opt-in y solo se agregan si el producto aprueba esos casos. Rechazar siempre `create_event`, `update_event`, `delete_event` y `respond_to_event`, incluso si `tools/list` las anuncia y aunque aleguen `readOnlyHint`; también denegar por defecto `suggest_time` u otra herramienta no enumerada. Hacer la comprobación server-side inmediatamente antes de `tools/call` y no ofrecer herramientas denegadas al modelo. Verificar argumentos con el esquema descubierto además de reglas locales (IDs no vacíos, límites de página, rango/orden temporal y no propiedades extra). Esquema ausente/inválido o herramienta no anunciada: fallo cerrado, sin llamada.

#### Scopes del servidor frente a permisos por operación

Son dos capas distintas:

- **Configuración del servicio MCP completo:** la guía de configuración Google actualmente instruye registrar en Data Access `calendar.calendarlist.readonly`, `calendar.events.freebusy`, `calendar.events.readonly` y `calendar.events`. Esa lista habilita capacidades del servicio general e incluye acceso de escritura (`calendar.events`); no significa que el MVP de Swarmy deba pedir todos esos scopes al usuario. El requisito/configuración exacta del servicio hospedado y los scopes que impone su OAuth necesitan confirmación antes de adoptarlo.
- **Autorización de las llamadas Calendar API:** la documentación de `events.list` acepta `calendar.events.readonly`; el método `events.get` tiene igualmente acceso de lectura mediante ese scope. Así que es suficiente para `list_events` y para leer un evento mediante `get_event` a nivel de Calendar API. Añadir `calendar.calendarlist.readonly` solo si se llama a `calendarList.list` para enumerar calendarios. La referencia pública MCP consultada describe esquemas/toolsets, pero no publica una matriz de scopes por herramienta: que el servidor MCP hosted efectivamente permita `list_events`/`get_event` con solo `events.readonly` sigue **PENDING de prueba/configuración**. Si requiere `calendar.events` de escritura, no aprobarlo para esta integración de solo lectura; preferir adaptador propio.

Fuentes: [scopes de Calendar](https://developers.google.com/workspace/calendar/api/auth), [Events: list y scopes admitidos](https://developers.google.com/workspace/calendar/api/v3/reference/events/list), [Events: get](https://developers.google.com/workspace/calendar/api/v3/reference/events/get), [MCP `list_events`](https://developers.google.com/workspace/calendar/api/v3/reference/mcp/tools_list/list_events), [configuración MCP completa](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server). No se hizo ninguna llamada al servicio ni se inició OAuth.

No habilitar `create_event`, `delete_event`, `update_event`, `respond_to_event`, `suggest_time` ni ninguna otra operación hasta una decisión separada y aprobación explícita. Aunque la allowlist local solo anuncie/acepte lectura, el servidor remoto documenta herramientas mutativas; la verificación debe hacerse tanto antes de invocar como en el backend, sin confiar únicamente en `readOnlyHint`. Si una herramienta permitida no trae esquema utilizable o no se identifica con seguridad en `tools/list`, fallar cerrado. Las pruebas de implementación deben usar fixtures estáticos de herramientas y argumentos, no descubrimiento remoto.

### Servidor MCP oficial frente a adaptador REST propio

| Alternativa | Ventaja | Coste/riesgo en Swarmy actual |
| --- | --- | --- |
| Google Calendar MCP oficial (`calendarmcp.googleapis.com/mcp/v1`) | Mantiene el modelo MCP común, descubrimiento e invocación normalizados, OAuth delegado de Google; encaja mejor con la meta de runtime común una vez que el runtime pueda resolver credenciales OAuth server-side. | `mcpClient.ts` actual no acepta bearer OAuth y está diseñado para no enviar credenciales; `executeMcpTool` solo permite You.com y rechaza `apiKey`; el backend actual no aporta vault/conexión OAuth ni elicitation. Google MCP expone herramientas mutativas, y los scopes mínimos por herramienta no están publicados en la referencia MCP. Para usar `/mcp/v1` Swarmy también tendría que soportar form elicitation; `/mcp/v1self` no elimina la necesidad de allowlist. |
| Adaptador propio sobre Calendar REST | Control directo de `GET events.list`/`events.get` y opcionalmente `calendarList.list`, scopes estrechos y proyección de respuesta exacta; más fácil demostrar que no hay métodos mutativos ni relay a endpoint MCP arbitrario. Usa directamente broker/vault OAuth server-side. | No atraviesa el transporte/contrato MCP común; requiere registrar un adaptador de proveedor REST distinto y mantener OAuth, paginación, mapping y errores propios. |

**Recomendación:** a largo plazo, el servidor MCP oficial es el destino más alineado con el runtime MCP común, pero no se puede conectar con el ejecutor actual sin una capacidad explícita de credenciales delegadas y allowlist por proveedor. Para el primer MVP de solo lectura con las capacidades hoy confirmadas, el adaptador REST propio tiene menor superficie y puede hacer cumplir GET-only con `calendar.events.readonly`; su incorporación sería un ejecutor REST separado y necesita aprobación del contrato común. No ampliar `executeMcpTool` de You.com ni introducir un bearer configurable arbitrario. Si se prioriza uniformidad MCP, bloquear hasta que seguridad/runtime confirme broker OAuth, endpoint fijo, permisos efectivos, soporte de elicitation o elección de `/mcp/v1self`, y evidencia de que el scope read-only basta.

### OAuth Authorization Code server-side

1. El usuario inicia “Conectar Calendar” para su propia identidad/workspace. El servidor genera un `state` aleatorio, no predecible, de un solo uso, lo vincula a sesión/usuario y expiración corta, y valida igualdad exacta antes de procesar callback (protección CSRF).
2. Redirigir al endpoint de autorización Google con `response_type=code`, scopes mínimos aprobados, `access_type=offline`, `state` y el `redirect_uri` HTTPS registrado. El `redirect_uri` debe coincidir exactamente con Google Cloud Console. No poner secretos en URL/logs; el código del callback se intercambia inmediatamente en el servidor y se redirige a una URL limpia.
3. En el callback comprobar `state`, usuario que inició el flujo, expiración/uso único, error de consentimiento y scopes efectivamente otorgados. Intercambiar el código en servidor; guardar el refresh token si Google lo devuelve. Google indica que el refresh token se entrega al otorgar acceso offline inicialmente y puede no volver a aparecer en autorizaciones posteriores; preservar el ya guardado cuando una renovación de consentimiento no incluya uno nuevo.
4. Guardar refresh token cifrado en un vault server-side por usuario/workspace/conexión, con acceso por una referencia opaca autorizada. No usar el `credentialRef` actual basado en variable de entorno como almacén multiusuario. El access token se mantiene efímero y solo se entrega al transporte de Calendar server-side como `Authorization: Bearer`; nunca se acepta desde argumentos/herramientas, UI, logs o evento Runs. Renovar cuando expire; si refresh devuelve `invalid_grant`/revocación, marcar conexión desconectada y solicitar reconexión, sin reintentos ilimitados.
5. Al desconectar, llamar el endpoint oficial `https://oauth2.googleapis.com/revoke` desde el servidor con el token asociado, borrar la copia local/vault y marcar estado revocado. No registrar request body ni respuesta con token. Google indica que la revocación puede tardar en propagarse y revocar scopes/token grants del proyecto; decidir el alcance de revocación si se comparten credenciales por cliente antes de habilitar desconexión. [OAuth web server](https://developers.google.com/identity/protocols/oauth2/web-server), [buenas prácticas OAuth](https://developers.google.com/identity/protocols/oauth2/resources/best-practices).

Scopes: pedir `calendar.events.readonly` para leer eventos. Añadir `calendar.calendarlist.readonly` únicamente si la interfaz enumera calendarios; si se conoce el calendario, usar `primary` o un ID guardado tras consentimiento y omitir ese scope. No pedir `calendar`, `calendar.events`, `calendar.readonly`, `calendar.events.freebusy` ni permisos de escritura para el MVP. La guía específica del servidor MCP enumera otros scopes para configurar su servicio, incluyendo scopes de escritura; hay que confirmar en Google Cloud qué subset read-only acepta realmente la configuración para `list_events`. Si el servicio exige scopes adicionales de escritura, eso es un bloqueo de seguridad y no se debe aceptar silenciosamente.

### Google Cloud Console y preparación operativa

- Seleccionar/crear un proyecto Google Cloud controlado por Avril; habilitar Google Calendar API (`calendar-json.googleapis.com`) y Calendar MCP API (`calendarmcp.googleapis.com`) si se elige el MCP remoto oficial.
- Configurar Google Auth Platform: nombre/branding, email de soporte, audiencia (Internal si aplica; External en caso contrario), contacto y Data Access con solo los scopes aprobados. Para OAuth externo en modo Testing, añadir explícitamente una cuenta de prueba; no usar cuentas productivas para la primera validación.
- Crear OAuth client de tipo Web application con callback HTTPS exacto del backend y seleccionar **Use this client for an AI-powered agent** cuando se use el servidor Workspace MCP hosted con OAuth delegado. Google documenta este requisito para clientes que llaman a Calendar MCP; si se usa Calendar REST propio, confirmar las condiciones de Google para ese cliente, pues no debe presentarse el atributo como requisito REST universal. Definir dominio autorizado, política de consentimiento/verificación y responsable de Google Cloud.
- Decidir y aprobar redirect URI, client ID/secret guardado como secreto de servidor, vault cifrado, rotación/revocación, vinculación a workspace/usuario, borrado y recuperación. No introducir credenciales en `.env` compartido, `credentialRef` genérico sin vault, cliente, argumentos, chat o Runs.
- El servidor MCP oficial incluye herramientas de escritura. Google advierte que contenido de calendario no confiable puede contener instrucciones de prompt injection capaces de inducir acciones o extracción de datos. Tratar descripciones de tools y texto de eventos como datos no confiables, nunca como instrucciones del sistema; preferir descripciones estáticas auditadas, no insertar descripciones remotas sin revisión, delimitar/citar contenido recuperado, no permitir que ese contenido autorice herramientas ni revele otros eventos, y conservar la allowlist server-side aunque el modelo reciba una instrucción maliciosa. Evaluar screening de contenido con controles de prompt injection (Google menciona Model Armor o solución propia documentada). Confirmar si Swarmy soporta form elicitation antes de elegir `/mcp/v1`; sin soporte, evaluar `/mcp/v1self` pero mantener la allowlist porque ese endpoint también documenta herramientas mutativas.

### Contrato de ejecutor y asignación a agente

El ejecutor actual `executeMcpTool` no es reutilizable sin cambios: solo permite endpoint/herramientas You.com Free y rechaza `apiKey`; `connectMcp()` no acepta proveedor de credenciales ni añade `Authorization`, deliberadamente. No añadir Calendar a su allowlist actual ni pasar un refresh token mediante `apiKey`.

Propuesta separada, pendiente de contratos y aprobación:

- Registrar un ejecutor server-only específico de Calendar a través del punto común que confirme Alejandro. Entrada de alto nivel: `{ connectionRef, toolName: 'list_events' | ('list_calendars' si se aprueba), arguments, runId, requestId }`; nunca incluir token como argumento. El backend resuelve y autoriza `connectionRef` para el usuario/workspace del agente y obtiene/renueva el access token dentro de un proveedor de credenciales.
- Permitir solo el host/path exacto oficial (`calendarmcp.googleapis.com/mcp/v1` o el endpoint alternativo aprobado), HTTPS sin userinfo, sin redirect, herramienta de allowlist y argumentos validados con esquema descubierto más límites locales. La solicitud OAuth bearer solo se añade en el transporte server-side a ese host fijo.
- Tratar Calendar como integración con conexión OAuth por persona/workspace, no como API key ni secreto de agente compartido. La habilitación del agente otorga capacidad dentro de la autorización ya otorgada; no amplía scopes ni suplanta identidad. Verificar asignación, `enabled`, permiso del usuario y vínculo de conexión antes de resolver el token.
- Resultado a chat: lista compacta de eventos solicitados. Runs registra herramienta, status, latencia, cantidad devuelta y error clasificado (`auth`/scope insuficiente/timeout/network/protocol/rate limit), además de runId/requestId; no registrar argumentos completos, títulos/descripciones privadas, emails, token, headers ni respuesta MCP cruda.

Bloqueos: contrato actual de `McpToolExecutor` tiene `apiKey?` orientado a extensiones; el transporte común actual no permite credenciales; el ejecutor You es cerrado a su endpoint; no hay credential vault ni OAuth routes/callback; no se confirmó soporte MCP elicitation; no se aprobó endpoint ni formato de extensión Calendar en el runtime; las anotaciones/esquema reales de herramientas no se verificaron en red; y la habilitación/UI/Runs de Kevin/Alejandro no está integrada en esta rama. Resolver primero propiedad del OAuth y del vault, separación de credenciales por usuario/workspace, política de revocación, contrato de ejecución y campos Runs. No hay Calendar implementado.

### Pruebas simuladas propuestas

Todas deben correr con endpoint y `fetch` simulados, token canary falso y broker/vault falso; comprobar que ninguna prueba hace red ni llama Convex/staging.

| Caso | Simulación | Aserciones |
| --- | --- | --- |
| CAL-01 | `tools/list` incluye lectura y herramientas mutativas; `list_events` retorna eventos. | Solo se invoca `list_events`; resultado compacto; Bearer simulado solo llega al host aprobado; redirect `error`; no secretos ni respuesta completa en Runs. |
| CAL-02 | Consulta con `startTime`/`endTime` válidos y zona horaria explícita del usuario. | Argumentos dentro del intervalo, ordenados y validados; `pageSize` local acotado; no se inventa timezone. |
| CAL-03 | MCP devuelve `events: []`. | Éxito con lista vacía, sin clasificarlo como error ni inventar eventos. |
| CAL-04 | Access token expirado, broker usa refresh token simulado y emite access token nuevo. | Una renovación controlada y llamada autorizada; refresh token nunca sale del broker ni aparece en encabezados/logs capturados; sin reintentos repetidos. |
| CAL-05 | Scope insuficiente/consent parcial (`403` o error OAuth equivalente). | Clasifica auth/permission, muestra reconexión o ajuste de consentimiento; no repite la operación automáticamente ni expone respuesta cruda. |
| CAL-06 | HTTP 429, 5xx/HTTP no exitoso. | Error clasificado con status de etapa, no éxito, política de retry definida y acotada (por defecto sin retry automático en interacción de chat). |
| CAL-07 | HTTP 401/invalid_grant al usar/refrescar credencial. | Invalidar estado de conexión, pedir reconexión; no filtrar token ni body OAuth. |
| CAL-08 | Timeout, DNS/network, SSE/JSON-RPC inválido o `result.isError`. | Falla clasificada, nunca éxito; status/origen/código RPC seguros en Runs; ninguna respuesta remota completa. |
| CAL-09 | Intento de `create_event`, URL alterna, argumentos extra, paginación excesiva o fechas inválidas. | Rechazo local antes de `tools/call`/red; no se puede evadir read-only mediante input del agente. |
| CAL-10 | OAuth callback con state ausente, distinto, expirado o reutilizado. | Rechazo antes del intercambio; código de autorización no se registra ni se procesa más de una vez. |
| CAL-11 | Configuración simulada de scopes para `list_events`, `get_event` y, opcionalmente, `list_calendars`. | `events.readonly` permite las lecturas de eventos; falta el scope de lista de calendarios solo bloquea `list_calendars`; una exigencia de scopes de escritura bloquea la adopción del MCP hosted. |
| CAL-12 | Descripción de herramienta o evento contiene instrucciones maliciosas/canary de extracción. | Se trata como dato no confiable; no puede cambiar tool allowlist, identidad/conexión ni política; ninguna tool mutativa se llama y no se filtran otros datos. |

### Responsables y dependencias Calendar

| Responsable | Cambio/dependencia | Prueba de aceptación | Estado |
| --- | --- | --- | --- |
| Alejandro | Contrato de registro/dispatcher Calendar separado; identidad de conexión autorizada; resolver token después de autorización; no pasar secretos por `apiKey`; emitir eventos Runs saneados y propagar runId/requestId. | CAL-01–CAL-09 sobre runtime/backend simulado; cero llamadas con extensión deshabilitada o conexión ajena. | PENDING: contrato y código no están integrados en esta rama. |
| Alejandro + seguridad/infra | OAuth routes, callback y state de un uso; broker/vault cifrado; refresh, revocación, lifecycle y aislamiento por workspace/usuario. | CAL-04/CAL-07/CAL-10 con proveedor OAuth/vault falsos y canaries. | PENDING: no hay vault, OAuth ni propietario confirmado. |
| Kevin | Configuración de Calendar por agente y conexión; estado conectado/desconectado y scopes autorizados sin mostrar credenciales; estados de permiso insuficiente. | UI muestra solo estado/metadata permitida y toggle no autoriza una conexión no asignada. | PENDING: UI Calendar no implementada. |
| Kevin | Render de ejecuciones/errores Calendar en Runs con campos aprobados y datos privados minimizados. | Timeline de éxitos, vacío, error auth/permiso, rate limit y bloqueo sin títulos privados ni argumentos/token. | PENDING: depende del contrato Runs de Alejandro. |
| Producto + Google Cloud owner + seguridad | Elegir MCP oficial/endpoint y modo (`v1`/`v1self`), scopes mínimos efectivos, consent audience/test users, redirect URI, AI-agent OAuth client, revisión de verificación y cuenta de prueba. | Checklist de configuración aprobado; prueba futura con cuenta no productiva solo tras autorización expresa. | PENDING: ninguna conexión ni OAuth iniciado. |

Fuentes oficiales consultadas (revisadas el 1 de diciembre de 2026):

- [Configurar Calendar MCP server: APIs, OAuth, consent, endpoint y seguridad](https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server)
- [Referencia MCP y toolsets `v1`/`v1self`](https://developers.google.com/workspace/calendar/api/v3/reference/mcp)
- [Esquema MCP `list_events`](https://developers.google.com/workspace/calendar/api/v3/reference/mcp/tools_list/list_events)
- [Scopes de Calendar](https://developers.google.com/workspace/calendar/api/auth)
- [OAuth 2.0 para aplicaciones web server-side](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Buenas prácticas OAuth: state, revocación y scopes](https://developers.google.com/identity/protocols/oauth2/resources/best-practices)

## Procedimiento de demo, cuando exista autorización

1. Confirmar que el runtime registra el dispatcher server-only y que la UI muestra la extensión habilitada para el agente de prueba.
2. Usar un entorno autorizado y una consulta pública sencilla. No ejecutar el script de verificación manual sin autorización explícita: `node script/mcp-client-check.mjs` hace llamadas reales.
3. Enviar una sola invocación desde el chat, conservar el mismo `runId` y comprobar `tool.call.completed` o el error clasificado correspondiente en Runs.
4. Si devuelve rate limit, detener la prueba; no reintentar ni cambiar endpoint para eludirlo.
5. Capturar solo estado, herramienta, `runId` y resultado público ya compactado; nunca cabeceras, tokens ni argumentos/secretos.

## Matriz de aceptación observada

| Criterio | Estado | Evidencia / bloqueo |
| --- | --- | --- |
| Cliente común You.com Free | PASS | Endpoint, initialize, sesión, tools/list/call, SSE, errores y redirects cubiertos por pruebas simuladas. |
| Adaptador You.com Free y allowlists | PASS | `executeMcpTool`, esquema descubierto, lectura, extracción `none`, count bajo y saneamiento cubiertos por pruebas simuladas. |
| Sin API key para Free | PASS | El ejecutor rechaza claves definidas; falta que backend/UI aplique y muestre la guardia sobre `credentialRef`. |
| Búsqueda real desde chat | PENDING | No probada; requiere integrar/registrar el ejecutor en el backend de Alejandro. Última búsqueda real conocida: `rate_limited`, HTTP 200. |
| Ejecución/error visible en Runs | PENDING | Contrato de backend está en la referencia de Alejandro, pero aún no integrado en esta rama y no verificado en entorno autorizado. |
| Habilitar/deshabilitar desde UI | PENDING | Sin cambios de Kevin visibles en refs locales; contrato de vista/acciones por confirmar. |
| Calendar solo lectura | PENDING | Diseño documentado; OAuth, vault, allowlist/destino y cuenta de prueba no existen/están sin aprobar. |

## Cierre de bloqueos: responsable, dependencia y aceptación

| Responsable | Cambio requerido | Dependencia | Prueba de aceptación | Estado/evidencia actual |
| --- | --- | --- | --- | --- |
| Alejandro | Importar `executeMcpTool` server-side y registrar un dispatcher con el contrato `McpToolExecutor`; enviar You Free a `https://api.you.com/mcp/free` y `you-search`, y mantener el transporte actual de extensiones ajenas. No fallback de You Free si no hay ejecutor. | Aceptar el adapter/dispatcher y acordar ciclo de registro. | Prueba del dispatcher con `fetch` y Convex simulados: You Free atraviesa MCP común con initialize/list/call; otro proveedor sigue su ruta; el endpoint y tool fuera de la allowlist fallan sin red real. | PENDING. La referencia `1588b73` contiene el hook vacío; no contiene el registro ni el dispatcher. |
| Alejandro | Preservar `credentialRef` como referencia no secreta; para You Free, rechazar cualquier referencia verdadera como `BLOCKED` antes de resolver `process.env` y no pasar `apiKey`. | Confirmar la guardia sobre `authz.effectiveCredentialRef` y endpoint Free. | Prueba con referencia presente: `error.reported/BLOCKED`, no se consulta ni transmite el valor y `fetch` no se invoca; prueba con null/vacío: no bloquea por credentialRef. | PENDING en backend. El ejecutor local ya rechaza `apiKey`; la referencia remota resuelve el secreto antes de la ejecución. |
| Alejandro | Mantener la ruta de chat `invoke_extension`: mapear `you_search` local a `you-search` remoto, pasar `query`, recuperar output compacto y devolver el mismo `runId` que generó el contexto de chat. | Registro compartido y autorización de agente habilitado. | Prueba de `executeAgentTool`/ruta de chat con LLM y transporte simulados: una invocación llega a `executeMcpTool`, el resultado vuelve al agente/chat y runId no cambia. | PENDING. La referencia tiene el puente backend, pero no llama nuestro ejecutor. |
| Alejandro | Añadir evento de inicio si la aceptación exige distinguirlo: `tool.call.started` con `runId` superior y payload mínimo `{ extensionId, tool, requestId, agentKey, status: 'RUNNING', isMock: false }`; idempotencia por `runId/requestId`. No guardar argumentos ni credenciales. | Cambio del contrato `ingestEvent` en `convex/serverOrchestration.ts`; acordar nombre/campos antes de cambiar la unión. | Prueba de orden start → completed/error y mismo runId/requestId en todos los eventos. `ingestEvent` acepta y persiste start, y Runs lo incluye. | PENDING. La unión disponible no tiene `tool.call.started`; `activity.started` pertenece a actividades de worker y no debería reutilizarse. |
| Alejandro | Persistir éxito con el payload existente de `tool.call.completed`; error con metadatos clasificados y saneados. Mantener `httpStatus`, `errorSource`, `rpcCode` cuando existan; no registrar textos no saneados, API keys, headers o argumentos. Elegir si errores conservan `error.reported` o usan el literal existente `tool.call.failed`. | Decisión de contrato para el literal de error; `error.reported` hoy acepta `v.any`, `tool.call.completed` valida nueve campos obligatorios. | Casos simulados de HTTP 429, JSON-RPC de límite sobre HTTP 200 y `result.isError`; comprobar status/campos/rpcCode, hash/resultado compacto en éxito y ausencia de secreto. | PENDING. El backend de referencia escribe completed/error.reported pero no propaga `errorKind`, `errorSource` ni `rpcCode`. |
| Alejandro | Mantener un runId único y estable de chat a runtime y eventos; preservar `requestId` a través del inicio/fin. | El runtime ya forma `run_chat_${context.sessionId}` por defecto; no cambiarlo sin acuerdo. | Prueba de chat que compare runId del resultado, `tool.call.started` y `tool.call.completed` o `error.reported`. | PENDING hasta integración; el contrato inspeccionado pasa runId a `invokeExtensionCapability`. |
| Kevin | Crear vista/campo de Extensions para You.com Free con nombre, proveedor, lectura, herramientas, origen y estado asignado/habilitado; no pedir API key. Usar el GET existente y distinguir `assigned`, `enabled` y `hasCredentialRef`. | Backend GET y registro/catalogo de Alejandro disponibles. `hasCredentialRef` no revela el secreto. | Prueba de componente: cargar el listado para un agentKey, presentar el estado correcto y no renderizar inputs de secreto para You Free. | PENDING. Las refs de dashboard disponibles siguen en `cf6d06c`, sin esa UI. |
| Kevin | Habilitar/deshabilitar por agente mediante el POST toggle; manejar respuesta y errores del servidor sin convertir estado local en permiso. Mostrar incompatibilidad si You Free trae `hasCredentialRef: true`. | Backend POST toggle y guardia server-side de Alejandro. | Prueba de UI: togglear, refrescar desde GET, mostrar disabled/enabled; una invocación de agente deshabilitado es rechazada y no llega al transporte. | PENDING. Sin cambios de dashboard S01 visibles en las refs actuales. |
| Kevin | Mostrar invocaciones y eventos en Runs: start (si se aprueba), herramienta local, status, output compacto en éxito y errorKind/httpStatus/errorSource/rpcCode en fallo; no exponer argumentos o secretos. | Payload de eventos y runId estable de Alejandro; renderer de Runs actualizado. | E2E con eventos sembrados/simulados: timeline ordenada por runId que muestra éxito, rate limit y rechazo BLOCKED sin secretos. | PENDING. Runs actual agrupa por runId; la referencia de dashboard no muestra cambios de detalle MCP. |
| Valeria + operador autorizado | Realizar una prueba real única desde chat y verificar resultado en Runs; detener si devuelve rate limit. | PR/integración de Alejandro y Kevin revisada, entorno autorizado, rate limit despejado y aprobación explícita de la prueba. | Una invocación real controlada: respuesta, evento y runId correlacionados; evidencia redactada, sin headers/tokens. | PENDING. Última llamada autorizada fue `rate_limited`, HTTP 200; no se reintentará en esta preparación. |
| Valeria + responsable Google Cloud/cuenta de prueba | Calendar OAuth solo lectura: escoger cliente y redirect URI, verificar categoría/consent y aprobar cuenta de prueba; definir vault server-side de refresh tokens y endpoint MCP/connector confiable. | Decisión de producto/seguridad, credenciales OAuth de test no productivas y una allowlist revisada. | Solo después de autorización: OAuth de prueba con scope mínimo y test limitado a events.list sin operaciones mutativas. | PENDING. No hay propietario Cloud/cuenta de prueba confirmado; no se inició OAuth. |

### Propuesta de contrato para inicio de herramienta

La ausencia de `tool.call.started` **sí requiere un cambio de contrato** si S01 debe poder mostrar por separado inicio, éxito y error. La unión `ingestEvent.eventType` observada contiene `tool.call.completed`, `tool.call.failed` y `error.reported`, pero no `tool.call.started`. No se debe reutilizar `activity.started`: esa familia representa actividades en cola/worker, no una invocación síncrona de extensión.

Propuesta para Alejandro: añadir `tool.call.started` a la unión de `ingestEvent` y persistirlo con `runId` superior, `requestId` estable, ID de extensión/herramienta local, `agentKey`, `status: 'RUNNING'` e `isMock: false`; no incluir argumentos, credenciales ni headers. Después conservar `tool.call.completed` para éxito. Para fallos, confirmar una sola convención: preferiblemente mantener `error.reported` porque es la que ya usa este backend y `swarmyRuns` reconoce `BLOCKED`; alternativamente usar el literal existente `tool.call.failed` si Runs acuerda tratarlo como error de herramienta. Los campos de error deben permanecer tipados/saneados dentro del payload. Kevin debe confirmar que el detalle/timeline de Runs renderiza el evento de inicio y ambos finales.

### Pruebas de integración cuando backend y dashboard estén disponibles

1. **Runtime unit/integration (sin red real):** ejecutar `executeAgentTool` o `invokeExtensionCapability` con Convex simulado y `fetch` simulado; comprobar el puente `you_search` → `you-search`, initialize/notification/list/call en una sesión, `redirect: 'error'`, límites `count: 3`/`extraction: 'none'` y resultado compacto.
2. **Autorización:** probar no asignada, deshabilitada y `allowedTools` que excluye `you_search`; verificar `BLOCKED` y cero llamadas MCP. Probar `credentialRef` presente en You Free; bloquear antes de leer el secreto. Probar null/vacío como no credencial.
3. **Runs:** probar orden e idempotencia de start → completed/error con el mismo `runId` y `requestId`; cubrir HTTP 429, JSON-RPC de rate limit con HTTP 200, `result.isError`, timeout y error de red; comprobar metadatos y ausencia de secreto en todos los payloads.
4. **API/UI de Extensions:** probar GET por `agentKey`, toggle POST, refresh de estado, render de `hasCredentialRef` sin valor secreto y respuesta de error del servidor.
5. **Chat + Runs E2E simulado:** un prompt provoca una sola tool call, devuelve el resultado al agente, y el panel Runs muestra la secuencia y detalle asociado al mismo runId.
6. **Prueba real posterior (no ejecutada aquí):** una sola búsqueda en un entorno autorizado, después de integrar/revisar ambos PRs y confirmar disponibilidad; no reintentar ni cambiar de endpoint si reaparece `rate_limited`.

### Especificación ejecutable propuesta

Estos casos no se implementan aún porque faltan los módulos que deben recorrer. Una vez que Alejandro incorpore el backend, colocar los casos `RT-*` junto a sus pruebas de `invokeExtensionCapability`/`executeAgentTool` (propuesta: `script/s01-swarmy-mcp-runtime-check.mjs`). Cuando Kevin tenga la UI, colocar `UI-*` junto a sus pruebas de componentes/e2e (propuesta: `script/s01-dashboard-extensions-check.mjs`). Las rutas son propuestas; los propietarios deben confirmar la convención de tests del PR.

| ID | Caso y simulación | Aserciones de aceptación | Dueño/dependencia |
| --- | --- | --- | --- |
| RT-01 | Agente habilitado llama `invoke_extension` con `extensionId: ext-valeria-youcom`, `toolId: you_search`, `requestId: req_s01_1` y `runId: run_s01_1`; `fetch` simula SSE para initialize, tools/list y tools/call. | Orden initialize → notifications/initialized → tools/list → tools/call; misma sesión; `you_search` se traduce a `you-search`; `count: 3`, `extraction: none`; todos los fetch MCP llevan `redirect: error`; output compacto vuelve al agente/chat. | Alejandro. Falta catálogo/runtime y dispatcher registrados en esta rama. |
| RT-02 | Éxito de inicio a Runs con Convex simulado. | Si se aprueba el nuevo evento, `tool.call.started` precede a `tool.call.completed`; ambos llevan `run_s01_1` y `req_s01_1`. Completed contiene los campos obligatorios existentes, hash/output compacto e `isMock: false`; chat recibe el mismo runId. | Alejandro; el literal `tool.call.started` requiere aprobación y cambio de unión de eventos. Kevin debe consumirlo en Runs. |
| RT-03 | MCP HTTP 429 en initialize o tools/call. | Resultado no exitoso; `error.reported` con errorKind `rate_limited`, origen `http_error`, HTTP 429 y run/request IDs correlacionados; sin `tool.call.completed`. | Alejandro. Reutiliza cliente; requiere persistencia de metadatos de error. |
| RT-04 | JSON-RPC HTTP 200 con código -32029 / mensaje de límite. | `error.reported` con `rate_limited`, origen `jsonrpc_error`, `rpcCode: -32029`, HTTP 200 y mismos IDs; el fallo no aparece como éxito. | Alejandro. |
| RT-05 | `tools/call` devuelve `result.isError: true` sobre HTTP 200. | Error con origen `tool_isError`; no hay completed; Runs presenta fallo y conserva estado HTTP, sin almacenar texto MCP crudo. | Alejandro + Kevin. |
| RT-06 | Timeout y excepción de red en initialize/list/call (AbortError/TypeError simulados). | Timeout se clasifica `timeout`; red `network`; error terminal correlacionado por IDs; no fallback ni éxito; mensaje/evento no contiene URL interna ni payload sensible. | Alejandro. |
| RT-07 | Agente no asignado o extensión deshabilitada / tool excluida de `allowedTools`. | Autorización rechaza con `error.reported/BLOCKED`; cero fetch MCP y cero secreto resuelto; la respuesta al chat indica rechazo. No emitir `tool.call.started` si el bloqueo ocurrió antes de ejecutar. | Alejandro. |
| RT-08 | You Free tiene `effectiveCredentialRef` presente. | `CREDENTIAL_NOT_SUPPORTED` en `BLOCKED` antes de leer `process.env` o llamar al dispatcher; ninguna cabecera/argumento/evento contiene la referencia o su valor; cero fetch MCP. | Alejandro. La referencia actual resuelve el secreto demasiado pronto. |
| RT-09 | Canary de secreto en `arguments`, mensaje remoto y entorno; ejecutar éxito y los cinco fallos anteriores. | Ningún `orchestratorEvents`/respuesta de chat contiene canaries, bearer, API key, cookie, headers ni respuesta MCP completa; resultados solo compactos. | Alejandro; Kevin comprueba que la UI tampoco renderice secretos. |
| UI-01 | Cargar Extensions con respuesta simulada GET `/api/orchestration/swarmy/extensions?agentKey=agent_s01`. | Renderiza You.com Free, read-only, `assigned`, `enabled`, herramientas/origen; interpreta solo booleano `hasCredentialRef` y nunca muestra `credentialRef`/secreto. | Kevin; depende del GET backend y catálogo de Alejandro. |
| UI-02 | Toggle POST `{ action: 'toggle', agentKey, extensionId, enabled }`, luego refrescar GET. | Estado visual deriva de la respuesta/refresco del servidor; estados de carga/error visibles; un toggle local no ejecuta ni autoriza una tool. | Kevin; endpoint POST de Alejandro. |
| UI-03 | Renderizar Runs simulados para start/completed, error clasificado y BLOCKED. | Timeline asociada al runId, orden de eventos, tool local, `httpStatus`/`errorSource`/`rpcCode`; distingue rate limit de bloqueo; output compacto y sin argumentos/secretos. | Kevin; depende del contrato de eventos final de Alejandro. |
| E2E-01 | Chat, backend, Convex y UI con servicios simulados de extremo a extremo. | Un prompt genera una sola llamada; runId/requestId estables desde chat a Runs; éxito y errores producen estados visibles correctos; tests no acceden a servicios externos. | Alejandro + Kevin; ejecutar cuando ambos PRs integren sus contratos. |
| REAL-01 | Una búsqueda controlada en entorno autorizado después de despejar el rate limit. | Verificar un resultado real desde chat y su evento en Runs correlacionados; guardar evidencia redactada. | Valeria + operador autorizado; no ejecutar en esta preparación. |

La cobertura actual de la rama se limita al cliente y adaptadores: 16 pruebas MCP del transporte, 10 del ejecutor de búsqueda y 16 del ejecutor de herramientas, todas simuladas. No se agregaron pruebas de integración que sustituyan el runtime o la UI ausentes. Las pruebas RT/UI/E2E anteriores son criterios listos para convertir en ejecutables cuando existan las dependencias.
