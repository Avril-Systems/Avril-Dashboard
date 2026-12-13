# Trello de solo lectura — diseño (sin código en este repositorio)

**Autoría:** Valeria Ramírez — rama `feat/s01-mcp` (PR #6).
**Consolidado en `main`:** 2026-12-13.

> **Estado: DISEÑO, NO CAPACIDAD.** El adaptador `src/lib/trelloReadTools.ts`, el verificador
> `script/trello-live-check.mjs` y sus pruebas **no están versionados** en este repositorio
> (quedaron como cambios locales en la rama original). Este documento conserva la
> investigación del proveedor y el contrato propuesto para que el trabajo no se pierda; no
> debe leerse como una integración disponible ni como un resultado PASS.

---

## 1. Estado del proveedor y del catálogo remoto

En la sesión de diciembre de 2026, `action_search` del DigitalOcean Action Gateway **no
descubrió herramientas Trello**; las búsquedas devolvieron herramientas de Firecrawl. Tampoco
se expuso un inventario de proveedores/conexiones del Gateway. Por ello:

- Trello como proveedor nativo del Gateway: **NO VERIFICABLE**.
- Estado de una conexión Trello en el Gateway: **NO VERIFICABLE**.
- Herramientas Trello invocables a través del Gateway: **no descubiertas**; no se ejecutó
  ninguna invocación.
- No se cambió ninguna conexión remota.

El adaptador descrito abajo registraría herramientas en el catálogo de extensiones MCP de
Avril y reutilizaría el executor compartido, pero su transporte sería REST `GET` directo a
Trello: **no habla MCP** con un servidor Trello ni es una conexión del Action Gateway.

## 2. Autenticación y permisos

Trello admite dos modos relevantes:

| Modo | Variables (solo nombres) | Cabecera | Scope |
|---|---|---|---|
| OAuth 2.0 (preferido) | `TRELLO_OAUTH_ACCESS_TOKEN` | `Authorization: Bearer <access_token>` | `read:board:trello` |
| Legacy (solo cuenta de pruebas) | `TRELLO_API_KEY`, `TRELLO_API_TOKEN` | `Authorization: OAuth oauth_consumer_key="…", oauth_token="…"` | `read` |

El adaptador elegiría OAuth 2.0 si el token existe; el modo legacy solo se activaría con
ambas variables legacy presentes. Los valores nunca se reciben del navegador ni de
argumentos del modelo, y se provisionan por el gestor de secretos del entorno servidor.

Referencias oficiales: [OAuth 2.0 y scopes](https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-client-configuration/),
[uso de access tokens Bearer](https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-confidential-client-usage/),
[autorización legacy](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/).

## 3. Contrato propuesto de las tres herramientas

Todas con permiso `read`, `requiresHumanApproval: false` y un executor con allowlist
cerrada. Origen fijo `https://api.trello.com/1`, solo HTTPS `GET`, sin redirecciones. Los IDs
de tablero/lista deben ser 24 caracteres hexadecimales; las colecciones se limitan a 100
elementos (50 por defecto).

| Herramienta | Entrada | Salida por elemento |
|---|---|---|
| `trello_list_boards` | `{ filter?: "open" \| "closed" \| "all", limit?: 1..100 }` | `{ id, name, url, closed }[]` |
| `trello_list_lists` | `{ boardId: 24 hex, filter?: "open" \| "closed" \| "all" }` | `{ id, boardId, name, closed, position }[]` |
| `trello_list_cards` | `{ targetType: "board" \| "list", targetId: 24 hex, filter?: "open" \| "closed" \| "all", limit?: 1..100 }` | `{ id, boardId, listId, name, url, closed, due, dueComplete, lastActivity }[]` |

No se devuelven descripciones, miembros, comentarios ni otros campos privados. Runs solo
conservaría `{ itemCount }` como salida resumida.

**Sin escrituras.** Una herramienta desconocida o de escritura, un endpoint distinto,
argumentos extra o IDs inválidos se rechazan antes de cualquier petición HTTP. Una futura
capacidad de escritura requeriría diseño separado, sandbox y autorización explícita.

## 4. Errores

`401` autenticación ausente/inválida · `403` acceso denegado · `400`/`404` entrada o recurso
inválido · `429` límite de solicitudes · timeout, red o JSON inválido → error genérico
saneado. El cuerpo de error del proveedor, el token y las cabeceras no se copian a la
respuesta ni a Runs. Se limita el tiempo de petición y se rechazan redirecciones.

## 5. Qué está probado y qué no

- **Probado localmente (reportado, no re-ejecutado):** lecturas simuladas, IDs y argumentos
  inválidos, colecciones vacías, 401/403 simulados, 429, credencial ausente, exclusión de
  campos sensibles y rechazo de escritura sin red.
- **Evidencia live reportada (11-dic-2026):** cuenta de pruebas con tablero sintético, modo
  legacy, HTTP 200 al listar tableros, listas y tarjetas; tres GET reales. Los casos
  `invalid_id`, `no_token` y `write_block` fueron rechazos locales sin red y **no** demuestran
  un 401/403 real de Trello.
- **No verificado:** OAuth 2.0 real, scope emitido, disponibilidad del proveedor en el
  Action Gateway, invocación desde staging y respuestas remotas 401/403.

**Para retomarlo** hace falta: confirmar si Trello está conectado al Gateway; credencial
OAuth 2.0 de solo lectura (o legacy de cuenta de pruebas); tablero autorizado con datos
sintéticos; y versionar el adaptador, sus pruebas y el verificador antes de declarar
cualquier PASS.
