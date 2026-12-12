# Cierre B2B y Extensions / Action Gateway

Contrato y reproducción: [B2B_ACTION_GATEWAY_CONTRACT.md](./B2B_ACTION_GATEWAY_CONTRACT.md).

Actualizado: 11 de diciembre de 2026. La evidencia operativa histórica se conserva con su fecha original.

## Entornos y referencias

- B2B original (Runs históricos documentados como dev): deployment `academic-chinchilla-476`; tenant `AVRIL_STAGING_TENANT`; workspace `ws_staging_01`. Ver [`SWARMY_ACTIVITIES.md`](./SWARMY_ACTIVITIES.md) y [`ACTIVITY_RESULTS.md`](./ACTIVITY_RESULTS.md).
- `account_qualification` y Extensions: deployment autorizado `next-ox-775`; tenant `AVRIL_STAGING_TENANT`; workspace `ws_staging_01`.
- Las extensiones se cierran por separado en [`S01-EXTENSIONS-CLOSEOUT.md`](./S01-EXTENSIONS-CLOSEOUT.md).

## Matriz final de criterios

| Criterio | Estado | Evidencia | Reproducción / límite |
|---|---|---|---|
| README versionado: contrato, inputs, clasificación, adaptadores, dependencias y JSON/CSV | PASS | harness/original/b2b/README.md; SWARMY_ACTIVITIES.md. Contrato B2B enlazado arriba. | Ejecutar los comandos de “Arnés B2B: contrato y reproducción” en B2B_ACTION_GATEWAY_CONTRACT.md. |
| b2b_intake_original: fixture sintética, clasificación, campos faltantes y borradores no enviados | PASS | Runs históricos: run_b2b_mwwsphi2_8gq3fe (API) y run_b2b_mwwssmw0_ztma4q (Dashboard); 10 solicitudes: 4 listas, 4 faltantes, 1 fuera de alcance y 1 duplicada; draftsNotSent=true. | Reproducir en modo reglas con fixture predeterminada; revisar JSON/CSV y enviado=false. |
| account_qualification: Run real autorizado y rechazo de localhost | PASS | Run run_b2b_mxfhgmwf_ubtmzf, HTTP 200, accesible, score 2/fit bajo; adicional run_b2b_mxgby3et_lnmj67, score 2/10. localhost respondió HTTP 400 BAD_INPUT antes de encolar. | Usar target público autorizado; localhost solo para verificar rechazo previo a GET. |
| Inventario y contrato del Gateway y extensiones | PASS — documentado | Contrato de siete puntos en B2B_ACTION_GATEWAY_CONTRACT.md; se distingue el cliente MCP de esta rama del runtime Extensions en feat/swarmy-s01. | Revisar el contrato. Este PASS es documental, no acredita merge ni despliegue integrado. |
| Diseño OAuth de proveedores | NO VERIFICABLE | Diseño y runbook local; no se completó consentimiento ni se validaron scopes en staging. | Sin prueba autenticada en staging no se eleva a PASS. |
| Extensions: descubrimiento, operador, you_search real y rechazos de sesión | PASS con límites | You.com you_search real HTTP 200 y evento en Runs; sin sesión HTTP 401; sesión sin permiso produjo OPERATOR_REQUIRED. | Ver S01-EXTENSIONS-CLOSEOUT.md. El 403 directo en GET /extensions no se capturó. Prospección devolvió results vacío. |
| Trello: adaptador de solo lectura en modo legacy | PASS — evidencia reportada | evidence/trello-live-check-2026-12-11.txt: tableros 1, listas 4, tarjetas 6; tres GET HTTP 200. | La evidencia fue aportada por la usuaria. invalid_id, no_token y write_block se rechazaron localmente sin red; no demuestran 401/403 reales. |
| OAuth 2.0 Trello y proveedor/conexión nativa del Action Gateway | NO VERIFICABLE | La evidencia Trello es legacy y local al adaptador; no informa disponibilidad ni conexión del Gateway. | Requiere confirmación administrativa y una prueba autorizada de OAuth/Gateway. |
| Invocación directa de lectura desde Codex por DigitalOcean Action Gateway | PASS — solo Codex | firecrawl_get_parse_formats, action_invoke con {}, succeeded; 25 formatos, 25 disponibles, 0 errores. Evidencia detallada abajo. | No prueba integración del runtime Dashboard/Swarmy ni rechazo por identidad sin permisos. |

## Bloqueos de DigitalOcean OAuth y staging

| Área | Intentado | Evidencia | Causa | Requisito exacto | Estado |
|---|---|---|---|---|---|
| OAuth / Dynamic Client Registration | Diseño Authorization Code + PKCE; no se envió registro ni consentimiento. | Client ID previo y token de gestión no localizados; registro remoto indeterminado; ver DIGITALOCEAN_ACTION_GATEWAY_STAGING_RUNBOOK.md. | No se puede descartar un cliente anterior y faltan configuración y consentimiento autorizados. | Administrador confirma si ya existe un cliente; si no, autoriza su registro y configura Client ID y callback HTTPS exacto en el proyecto Preview Avril existente. | BLOQUEADO |
| Vercel Preview | Se identificó el Preview Avril esperado; el acceso/configuración remota no se verificó en esta entrega. | Runbook marca hostname/configuración OAuth remota por verificar. | No se ha confirmado permiso efectivo del proyecto Avril ni callback publicado. | Ingeniero verifica acceso al proyecto Avril existente, hostname/callback HTTPS y variables Preview; no usar el proyecto personal independiente. | BLOQUEADO |
| Convex staging next-ox-775 | Preparación local; no se ejecutó deploy ni consulta remota. | El runbook enumera funciones, tablas, índices y configuración server-side pendientes de confirmar. | No está demostrado que el deployment contenga el contrato OAuth requerido. | Autorización exacta para el deployment y verificación del schema/funciones antes de aplicar una actualización selectiva. | BLOQUEADO |
| Action Gateway externo en Dashboard/Swarmy | Hubo prueba directa Codex → Gateway → Firecrawl, no llamada desde Swarmy. | No hay Run de Swarmy ni prueba negativa de identidad contra el runtime integrado. | OAuth y conexión desplegada del runtime no están verificadas. | Después de resolver Vercel, Convex y OAuth, ejecutar una lectura allowlisted desde Swarmy y rechazo negativo autorizado; guardar evidencia saneada del Run. | BLOQUEADO |

## Retención de estados OAuth (pendiente de Convex staging)

La ruta callback rechaza localmente un state expirado antes de invocar su consumo en Convex; por eso, los states abandonados o expirados pueden conservar su hash y metadatos en `digitalOceanOAuthStates`. No se ejecuta limpieza remota ni se ha desplegado una función para hacerlo.

Diseño de limpieza: agregar un índice Convex por `expiresAt` y una mutation interna acotada que consulte y elimine únicamente filas con `expiresAt <= now`, con límite fijo por lote. Debe ser invocable solo por una tarea interna autorizada después de desplegar schema y código; no debe tocar filas todavía válidas ni recibir IDs de filas del navegador. Antes de habilitarla se requiere validar generación local de Convex, probar lotes con fixtures expirados y vigentes y desplegar en staging. Hasta entonces, la retención de filas expiradas queda **BLOQUEADA**; no se agregaron crons ni mutations.

Las rutas OAuth establecen `Cache-Control: no-store` y `Referrer-Policy: no-referrer`, incluidas respuestas tempranas. El authorization code llega en el query string estándar del callback; el código de aplicación no lo registra, pero la redacción de URLs en access logs, proxy y APM depende de la configuración del hosting y sigue por verificar en staging.

## Comportamiento y seguridad

### Evidencia de DigitalOcean Action Gateway desde Codex

- Fecha: 2026-12-09.
- Cliente MCP: Codex CLI. Gateway: DigitalOcean Action Gateway.
- Endpoint: `https://actions.do-ai.run/mcp/endpoint/00a14fb0-0fff-4511-8621-03b29e8f9748`.
- Actor ID: `Avrilsy`. Proveedor: Firecrawl.
- Herramienta: `firecrawl_get_parse_formats` (Get Parse Formats).
- Operación: `action_invoke`; argumentos: `{}`.
- Resultado: `succeeded`; `success_count: 1`; `error_count: 0`.
- Formatos devueltos: 25; disponibilidad: 25 de 25 con `available: true`.
- Credencial Firecrawl: aceptada. Aprobación manual: no solicitada. HTTP: no informado.
- El Gateway devolvió correctamente los formatos de parser. Esto demuestra una invocación real de solo lectura desde Codex a través del Action Gateway y que Firecrawl respondió correctamente.
- Esta evidencia no demuestra integración del Gateway con el runtime del Dashboard/Swarmy, rechazo de acceso de un usuario sin permisos ni un flujo OAuth de otro proveedor. Estos criterios siguen pendientes y no se elevan a PASS por esta prueba.

- Descubrimiento GET: consulta el catálogo del tenant/workspace desde Convex; no muta registros.
- Invocación: primero consulta autorización (extensión asignada/habilitada, agente y herramienta permitida); herramientas `write` o `requiresHumanApproval` requieren `humanApproved: true`.
- La invocación real persiste `tool.call.completed` o un evento de error en Runs. `you_search` hace una llamada de red a You.com; por eso la ejecución no es solo lectura del punto de vista del sistema de auditoría, aunque la herramienta no modifica el sitio externo.
- El POST de administración de Extensions puede registrar defaults o cambiar habilitaciones; no se usó para este cierre ni se cambiaron asignaciones.
- El worker B2B en modo `reglas` usa fixtures sintéticos, produce archivos/resultados JSON y CSV y mantiene `enviado: false`. No se usó modo modelo ni se enviaron comunicaciones.

## Reproducción sin repetir ahora las ejecuciones

1. B2B local: ejecutar los dos comandos del README desde `harness/original/b2b`; inspeccionar `crm/leads.json` y `crm/leads.csv`, incluyendo estados, `faltantes`, `preguntas`, `borrador_respuesta` y `enviado: false`.
2. B2B Dashboard: usar la actividad original desde `/agents/swarmy`, dejar solicitudes/sector vacíos y elegir `reglas`; revisar estado y resultado en Runs. La asignación y el worker escriben en el entorno dev.
3. Extensions: con operador autorizado, `GET /api/orchestration/swarmy/extensions?agentKey=<agentKey>` descubre catálogo. La invocación se realiza por `POST /api/orchestration/swarmy/extensions/invoke`; requiere extensión asignada y habilitada. Una ejecución vuelve a llamar al proveedor y escribe el evento de auditoría, así que no repetirla solo para obtener el `runId` faltante.
4. Rechazo probado sin sesión: repetir GET o POST sin sesión produce 401. El 403 pendiente exige una sesión real autenticada no autorizada; no se sustituye por 401.

## Diferencia entre ramas y estado de entrega

Al 9 de diciembre se reportó una diferencia de 170 commits respecto a main; la capa de Extensions es distinta y el merge no está probado. No se incorporó main.

El código OAuth DigitalOcean y el adaptador/script Trello continúan como cambios locales sin commit en el checkout de origen; no se copiaron a feat/s01-mcp ni se publicaron/desplegaron. Este paquete entrega solo documentación. Los estados pendientes permanecen BLOQUEADO o NO VERIFICABLE; el cierre documental no los convierte en capacidad funcional.
