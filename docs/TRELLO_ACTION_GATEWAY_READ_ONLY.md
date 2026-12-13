Estado al 11 de diciembre de 2026: consultar la [matriz final B2B / Action Gateway](./B2B_ACTION_GATEWAY_CLOSEOUT.md#matriz-final-de-criterios), fuente única del estado.
# Trello: estado del Action Gateway y lector de solo lectura

Fecha de revisión: 2026-12-11.

## Estado del proveedor y del catálogo remoto

En esta sesión, `action_search` no descubrió herramientas Trello; las búsquedas disponibles devolvieron herramientas de Firecrawl. Tampoco se expuso una herramienta de inventario de proveedores/conexiones del DigitalOcean Action Gateway. Por ello:

- Trello como proveedor nativo del Gateway: **NO VERIFICABLE**.
- Estado de una conexión Trello en el Gateway: **NO VERIFICABLE**.
- Herramientas Trello invocables a través del Gateway en esta sesión: **no descubiertas**. No se ejecutó ninguna invocación.
- No se cambió ninguna conexión remota.

El adaptador local descrito abajo registra herramientas en el catálogo de extensiones MCP de Swarmy y reutiliza su executor compartido, pero su transporte de proveedor es REST `GET` directo a Trello; no habla el protocolo MCP con un servidor Trello ni es una conexión del Action Gateway. Su implementación local tampoco demuestra que esté desplegado o conectado a una cuenta Trello.

## Autenticación y permisos

La documentación oficial de Trello admite dos modos de autenticación relevantes para el adaptador:

- **OAuth 2.0 (preferido):** `TRELLO_OAUTH_ACCESS_TOKEN`, enviado como `Authorization: Bearer <access_token>`. El scope de lectura es exactamente `read:board:trello`; la tabla oficial indica que cubre lectura de tarjetas y listas en tableros (también comentarios, que esta integración no solicita ni devuelve).
- **Legacy (solo cuenta de pruebas):** `TRELLO_API_KEY` y `TRELLO_API_TOKEN`, con token creado usando `scope=read`. Se envían en el encabezado documentado `Authorization: OAuth oauth_consumer_key="<apiKey>", oauth_token="<apiToken>"`, no en parámetros URL. Este modo queda restringido a una cuenta Trello de pruebas y no se recomienda para uso normal.

El adaptador elige OAuth 2.0 si `TRELLO_OAUTH_ACCESS_TOKEN` tiene valor; si no, elige legacy solo cuando ambas variables legacy están presentes. La variable de token OAuth sola invalida el modo legacy parcialmente configurado; los valores nunca se reciben del navegador ni de argumentos. El scope configurado/emitido para una app OAuth 2.0 concreta, la creación del token legacy de prueba y la compatibilidad de la conexión con el Gateway quedan **a confirmar** por el administrador. El propietario del tablero debe tener acceso al recurso. No se solicitan credenciales personales por chat ni se registran tokens en logs; la provisión y rotación se hace por el gestor de secretos del entorno servidor.

Referencias oficiales: [OAuth 2.0 y tabla de scopes](https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-client-configuration/), [uso de access tokens Bearer](https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-confidential-client-usage/), [autorización REST legacy y scope `read`](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/) y [Boards API](https://developer.atlassian.com/cloud/trello/rest/api-group-boards/).

## Herramientas locales y contrato

Las tres herramientas están en `src/lib/trelloReadTools.ts`, catalogadas como permiso `read`, con `requiresHumanApproval: false`; el executor mantiene una allowlist cerrada. La ruta de invocación existente conserva `guardRequest` y la consulta de autorización de Convex exige extensión habilitada/asignada y herramienta permitida para el agente/workspace antes de ejecutar. Todas las solicitudes a Trello son HTTPS `GET` al origen fijo `https://api.trello.com/1`, sin redirecciones. Los identificadores de tablero/lista deben ser de 24 caracteres hexadecimales. Las colecciones se limitan a 100 elementos (por defecto, 50); la respuesta solo proyecta los campos descritos aquí.

| Herramienta | Entrada | Salida por elemento |
|---|---|---|
| `trello_list_boards` | `{ "filter"?: "open" \| "closed" \| "all", "limit"?: integer 1..100 }` | `{ id, name, url, closed }[]` |
| `trello_list_lists` | `{ "boardId": string de 24 hex, "filter"?: "open" \| "closed" \| "all" }` | `{ id, boardId, name, closed, position }[]` |
| `trello_list_cards` | `{ "targetType": "board" \| "list", "targetId": string de 24 hex, "filter"?: "open" \| "closed" \| "all", "limit"?: integer 1..100 }` | `{ id, boardId, listId, name, url, closed, due, dueComplete, lastActivity }[]` |

No se devuelven descripciones, miembros, comentarios ni otros campos privados. Runs conserva solamente `{ itemCount }` como salida resumida; los datos proyectados se devuelven al solicitante autorizado de la invocación.

No hay herramienta ni ruta de escritura en la allowlist. Una herramienta desconocida o de escritura, un endpoint distinto, argumentos extra o IDs inválidos se rechazan antes de hacer una petición HTTP. El diseño no incluye una opción para aprobar escrituras: cualquier futura capacidad de escritura necesitaría diseño separado, sandbox de prueba y autorización explícita, y no forma parte de esta integración.

## Errores

- `401`: autenticación ausente/inválida; se entrega mensaje genérico, sin cuerpo del proveedor.
- `403`: Trello denegó acceso al recurso; se entrega mensaje genérico.
- `400` / `404`: entrada o recurso inválido/no disponible.
- `429`: límite de solicitudes.
- Timeout, red o respuesta JSON/protocolo inválida: error genérico saneado.

El cuerpo de error del proveedor, token y encabezados no se copian a la respuesta ni a Runs. Se limita el tiempo de la petición y se rechazan redirecciones. La evidencia legacy reportada el 11 de diciembre se resume en el archivo trello-live-check-2026-12-11.txt de esta carpeta. La credencial incorrecta y la denegación real 401/403 no se probaron contra Trello.

## Reproducción futura

Precondiciones: tener un entorno autorizado, `TRELLO_OAUTH_ACCESS_TOKEN` configurado server-side con scope `read:board:trello`, y la extensión `ext-avril-trello-read` sembrada, asignada y habilitada para el agente/workspace que hará la prueba. La extensión se agrega a `DEFAULT_W46_EXTENSIONS`; este trabajo no ejecutó el registro/seeding de Convex ni una llamada a un entorno remoto.

Con la sesión de operador habitual y una ejecución de prueba autorizada, invocar `POST /api/orchestration/swarmy/extensions/invoke` con el contrato que use esa ruta:

```json
{
  "agentKey": "<agente autorizado>",
  "runId": "<run de prueba existente>",
  "extensionId": "ext-avril-trello-read",
  "toolId": "trello_list_boards",
  "args": { "filter": "open", "limit": 10 }
}
```

Tomar un `id` de tablero devuelto para llamar `trello_list_lists` con `{ "boardId": "<id>" }`; luego tomar el ID de lista y llamar `trello_list_cards` con `{ "targetType": "list", "targetId": "<id>" }`. Verificar HTTP 200, campos proyectados, el número de elementos en Runs y ausencia de escrituras. No repetir llamadas solo para generar evidencia: cada invocación externa consulta Trello y registra un evento de Run. No se proporciona un token, ID real ni resultado ficticio en este ejemplo.

## Evidencia de prueba live

Evidencia reportada para una cuenta Trello de pruebas con tablero sintético: [salida saneada del 11 de diciembre](./evidence/trello-live-check-2026-12-11.txt). Se informó modo legacy, HTTP 200 para listar tableros/listas/tarjetas y tres GET reales. invalid_id, no_token y write_block fueron rechazos locales sin red; NO demuestran una respuesta HTTP 401/403 de Trello. OAuth 2.0 y disponibilidad del proveedor/conexión en Action Gateway siguen NO VERIFICABLES.
## Prueba real

El verificador `script/trello-live-check.mjs` no carga `.env.local`, no lee argumentos y solo mira variables de entorno del proceso. Requiere un modo de autenticación completo y estas variables:

- Modo preferido: `TRELLO_OAUTH_ACCESS_TOKEN`, access token OAuth 2.0 Bearer entregado por el gestor de secretos y autorizado con `read:board:trello`.
- Solo cuenta de pruebas: `TRELLO_API_KEY` y `TRELLO_API_TOKEN`, provisionados por el gestor de secretos; el token debe haber sido autorizado con `scope=read`.
- `TRELLO_TEST_BOARD_ID`: ID del tablero autorizado de prueba, con datos sintéticos y al menos una lista.

Si existe el token OAuth 2.0, tiene prioridad aunque también existan las variables legacy. Sin un modo completo o sin el ID del tablero, el script termina `SKIPPED` antes de cargar el adaptador y antes de hacer red.

Comando exacto, desde la raíz del repositorio, una vez configuradas ambas variables en el entorno de ejecución:

```powershell
node script/trello-live-check.mjs
```

Si falta cualquiera de las variables, el script termina con `SKIPPED`, enumera solo el nombre ausente y no hace llamadas de red. Con ambas variables, el resultado esperado es:

| Caso | Resultado esperado |
|---|---|
| Listar tableros | `PASS`, HTTP 200 y conteo; nunca imprime nombres ni IDs. |
| Listar listas del tablero configurado | `PASS`, HTTP 200 y conteo. |
| Listar tarjetas de la primera lista devuelta | `PASS`, HTTP 200 y conteo. Si el tablero no tiene listas, `SKIPPED`; preparar al menos una lista sintética para completar este caso. |
| ID malformado | `PASS`, rechazado localmente antes de la red, HTTP `n/a`, conteo 0. |
| Sin credenciales | `SKIPPED`, lista solo los nombres de variables ausentes y no hace red. Con credenciales, la subprueba local sin token debe ser `PASS`, HTTP `n/a`, conteo 0. |
| Intento de herramienta de escritura | `PASS`, rechazo por allowlist antes de la red, HTTP `n/a`, conteo 0. |
| Resumen | `PASS` si no falló ningún caso ejecutable y muestra solo el conteo total de GET reales. |

El verificador imprime únicamente `MODE oauth2` o `MODE legacy`, estados, códigos HTTP y conteos; no imprime credenciales ni datos de Trello. Su guard permite únicamente `GET` HTTPS al origen Trello fijo; las pruebas de ID malformado, falta de token y escritura usan un fetch simulado que falla si llega a ser llamado. El script no incluye una ruta para enviar métodos de escritura.

Guardar como evidencia: fecha/hora, commit revisado, entorno de staging, confirmación administrativa de la conexión, nombres de variables presentes (sin valores), salida saneada PASS/FAIL/HTTP/count y Run ID si se invocó mediante el Dashboard. No guardar tokens, cabeceras, nombres de tableros, IDs, títulos ni contenido de tarjetas. `SKIPPED` o una lectura local directa no demuestra integración del Dashboard ni disponibilidad nativa del Gateway.

### Plantilla de bloqueo

**Estado: BLOQUEADO — falta precondición externa.** Para ejecutar la prueba se requiere: (1) confirmación del administrador sobre si Trello está conectado y expuesto como proveedor/herramientas en el DigitalOcean Action Gateway; (2) credencial OAuth 2.0 de solo lectura con `read:board:trello`, o credenciales legacy con `scope=read` únicamente para la cuenta de pruebas, entregadas al entorno servidor por el gestor de secretos; (3) tablero de pruebas autorizado con datos sintéticos y al menos una lista; y (4) extensión `ext-avril-trello-read` sembrada, asignada y habilitada en staging para el agente/workspace de prueba. Hasta recibir estas precondiciones no hay resultado real y no se marca PASS.

## Pruebas locales y pendientes externos

`node --test script/trello-read-tools-tests.mjs` usa respuestas simuladas y cubre lecturas, IDs/argumentos inválidos, colecciones vacías, denegación de autenticación/permisos (401/403), 429, credencial ausente, exclusión de campos sensibles y rechazo de herramienta de escritura sin red. Esto no valida credenciales reales, scopes, disponibilidad de un tablero ni permisos de una conexión.

Pendiente: confirmar con el administrador si Trello está conectado al Gateway y si expone herramientas nativas; la prueba reportada no responde esa pregunta. Una invocación de la extensión local desde staging, OAuth 2.0 y respuestas remotas 401/403 permanecen sin verificar. La integración Gateway/Swarmy queda BLOQUEADA para validación externa y su disponibilidad como proveedor nativo NO VERIFICABLE.
