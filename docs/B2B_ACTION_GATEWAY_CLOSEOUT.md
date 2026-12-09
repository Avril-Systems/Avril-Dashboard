# Cierre B2B y Extensions / Action Gateway

Fecha: 2026-12-09. Matriz basada en documentación versionada, Runs ya observados y capturas compartidas. No se repitieron pruebas para preparar este cierre.

## Entornos y referencias

- B2B original (Runs históricos documentados como dev): deployment `academic-chinchilla-476`; tenant `AVRIL_STAGING_TENANT`; workspace `ws_staging_01`. Ver [`SWARMY_ACTIVITIES.md`](./SWARMY_ACTIVITIES.md) y [`ACTIVITY_RESULTS.md`](./ACTIVITY_RESULTS.md).
- `account_qualification` y Extensions: deployment autorizado `next-ox-775`; tenant `AVRIL_STAGING_TENANT`; workspace `ws_staging_01`.
- Las extensiones se cierran por separado en [`S01-EXTENSIONS-CLOSEOUT.md`](./S01-EXTENSIONS-CLOSEOUT.md).

## Checklist de aceptación

| Criterio | Estado | Evidencia / límite |
|---|---|---|
| README versionado: contrato, inputs, clasificación, adaptadores, dependencias y JSON/CSV | **PASS** | [`harness/original/b2b/README.md`](../harness/original/b2b/README.md) documenta el arnés original y su integración al Dashboard; [`SWARMY_ACTIVITIES.md`](./SWARMY_ACTIVITIES.md) documenta el worker y la cola. |
| `b2b_intake_original`: fixture sintética, clasificación, faltantes y borradores no enviados | **PASS** | Dev documentado: `run_b2b_mwwsphi2_8gq3fe` (API), `run_b2b_mwwssmw0_ztma4q` (Dashboard); 10 solicitudes: 4 listas, 4 con datos faltantes, 1 fuera de alcance y 1 duplicada; `draftsNotSent: true`. El resultado también está descrito en [`ACTIVITY_RESULTS.md`](./ACTIVITY_RESULTS.md) y la actividad UI en [`HARNESS_AGENT_TOOLS.md`](./HARNESS_AGENT_TOOLS.md). |
| `account_qualification`: target público, señales/razones y estado/resultados reales en Runs | **PASS** | Run `run_b2b_mxfhgmwf_ubtmzf` recuperado del deployment `next-ox-775`: Avril Systems, HTTP 200, accesible, score 2, fit bajo; razones registradas: canal de contacto o formulario y jerarquía H1 clara. Captura adicional: Run `run_b2b_mxgby3et_lnmj67`, actividad `act_mxgby3et_lnmj67`, real/completada, score 2/10. |
| Target inválido para `account_qualification` | **PASS** | Evidencia compartida: HTTP 400 `BAD_INPUT`, rechazado antes de encolar; no crea Run. |
| Gateway local de Extensions/MCP: inventario y contrato del Dashboard | **PASS — capa local documentada** | Se reutilizan `GET /api/orchestration/swarmy/extensions`, `POST /api/orchestration/swarmy/extensions/invoke`, Convex `listWorkspaceExtensions`/`authorizeExtensionInvocation`, persistencia `orchestratorEvents` y el cliente MCP común `src/lib/mcpClient.ts`; no se duplicó el transporte MCP. El catálogo define `inputSchema`, permiso `read`/`write` y `allowedTools` por agente. |
| Conexión con un Action Gateway externo separado | **BLOQUEADO** | Esta rama no identifica endpoint, SDK ni contrato de un servicio Action Gateway independiente. Para conectarlo sin duplicarlo se necesita su URL/API documentada y el mecanismo autorizado de identidad; hasta entonces queda documentado el gateway local de Extensions, no una conexión externa. |
| Identidad de operador | **PASS — operador reconocido** | `guardRequest` acepta sesión cuya wallet pertenece a `SWARMY_OPERATOR_WALLETS` o token de Dashboard configurado en servidor. Una sesión válida fuera del allowlist recibe 403; no se ejecutó esa prueba. |
| OAuth y scopes delegados | **BLOQUEADO** | You.com Free se ejecutó con `credentialRef: NONE`; el flujo no valida OAuth ni scopes de usuario. Para cerrar: integrar un proveedor OAuth de prueba, contar con app/consentimiento de dev autorizado y documentar los scopes concedidos. No se declara OAuth funcional. |
| Operación de lectura vía extensión | **PASS** | You.com `you_search`, evento real `tool.call.completed`, `isMock: false`, HTTP 200, 1843 ms y tres resultados en Soporte. Prospección también tuvo una llamada real HTTP 200, 1510 ms, pero `results: []`. La captura de Soporte no muestra su `runId`; el evento sí muestra herramienta, agente y salida. |
| Rechazo de acceso sin sesión | **PASS** | GET de descubrimiento y POST `/invoke` sin sesión devolvieron HTTP 401. La consulta directa de actividades también dio 401 en PowerShell sin sesión; el resultado se verificó en la UI Runs. |
| Rechazo de sesión autenticada sin permiso de operador | **PASS — guard demostrado** | La respuesta de diagnóstico confirma sesión válida y la ruta protegida devuelve `OPERATOR_REQUIRED`. El guard común asigna HTTP 403 cuando la sesión no pertenece al allowlist; GET Extensions y POST invoke usan ese mismo guard. La dirección de wallet se omite. |
| Trello MCP (opcional) | **NO VERIFICADO — no bloquea** | La búsqueda local del código de esta rama no encontró una extensión Trello. No se consultó un gateway remoto ni se implementó MCP de Trello; por ello no se afirma que Trello esté disponible o ausente en otro gateway. |

## Comportamiento y seguridad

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

## Estado de entrega

Los criterios B2B tienen evidencia PASS enlazada a los Runs y a los documentos versionados. Extensions demuestra descubrimiento, operador, invocación real de lectura y rechazo sin sesión. OAuth delegado y la conexión a un Action Gateway externo quedan BLOQUEADOS por falta de proveedor/contrato autorizado; el rechazo de operador quedó demostrado por `OPERATOR_REQUIRED` y el guard compartido de Extensions. El opcional Trello queda sin verificar. El cierre no presenta los bloqueos como funcionalidades.

Contrato y reproducción: [B2B y Extensions](./B2B_ACTION_GATEWAY_CONTRACT.md).
