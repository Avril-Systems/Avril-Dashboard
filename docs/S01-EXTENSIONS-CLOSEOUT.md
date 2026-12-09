# S01 Extensions — cierre de validación

Fecha del cierre documental: 2026-12-09.

## Entorno

- Deployment Convex: `next-ox-775`
- Tenant: `AVRIL_STAGING_TENANT`
- Workspace: `ws_staging_01`
- Alcance: evidencia de Extensions en staging. No se incluyen credenciales, cookies ni datos privados.

## Resultados demostrados

El código de S01 Extensions vive en feat/swarmy-s01; esta rama (feat/s01-mcp) contiene la documentación de cierre.

| Criterio | Estado | Evidencia registrada |
|---|---|---|
| Descubrimiento de Extensions | **PASS** | El GET de descubrimiento respondió correctamente en Soporte, B2B, Prospección y Marketing. |
| Autenticación de operador | **PASS** | La sesión utilizada fue reconocida como operador autorizado. |
| Invocación real de You.com `you_search` | **PASS — ejecución** | Hay eventos reales `tool.call.completed` en Prospección y Soporte, ambos HTTP 200 e `isMock: false`. |
| Respuesta de You.com en Prospección | **PASS — respuesta recibida** | `results` vacío; 1510 ms. Run indicado en el registro de texto: `run_chat_m97avpt8qpfke4yjbd2xfbytqn8j4t24`. |
| Respuesta de You.com en Soporte | **PASS — respuesta recibida** | Tres entradas en `results`; 1843 ms. La captura muestra los títulos EES - Foreign exchange market, Dólar hoy en México y Tasa, gráfico y noticias en vivo de USD/MXN. La captura no muestra el `runId`. |
| Rechazo sin sesión en descubrimiento | **PASS** | `GET /api/orchestration/swarmy/extensions?agentKey=orchestrator` respondió HTTP 401. |
| Rechazo sin sesión en invocación | **PASS** | `POST /api/orchestration/swarmy/extensions/invoke` sin credenciales y con `{}` respondió HTTP 401. |

La consulta directa de actividades desde PowerShell también respondió HTTP 401 porque no llevaba sesión autenticada. El detalle de `account_qualification` se revisó en la interfaz Runs; ese 401 no demuestra que falte el resultado ni lo sustituye.

## Lectura correcta de los resultados

La llamada de Prospección completó el transporte y devolvió `{"results":[]}`. No produjo resultados de búsqueda.

La llamada de Soporte sí devolvió tres resultados. Se registra el contenido observado, sin afirmar una evaluación independiente de su utilidad. La evidencia disponible de esta llamada no incluye su `runId`, por lo que su evento no puede enlazarse a un Run concreto desde este documento.

## Pendiente o no demostrado

| Criterio | Estado | Detalle |
|---|---|---|
| Rechazo de sesión autenticada sin permisos de operador | **PASS — guard demostrado en Runs** | La respuesta de diagnóstico confirma sesión válida y la ruta protegida devuelve `OPERATOR_REQUIRED`; el guard común asigna 403 y protege GET Extensions y POST invoke. La dirección de wallet se omite. |
| OAuth / identidad delegada del proveedor | **NO DEMOSTRADO** | You.com Free aparece con `credentialRef: NONE`; estas llamadas no validan OAuth. |
| Referencia del evento de Soporte a Runs | **PENDIENTE** | La captura del evento con tres resultados no muestra `runId`. |

## Contrato y reproducción

El descubrimiento es `GET /api/orchestration/swarmy/extensions?agentKey=<agentKey>`. Requiere una sesión del Dashboard reconocida como operador o el mecanismo de operador configurado en el servidor. Devuelve las extensiones del workspace y su estado para el agente. El GET consulta Convex sin cambiar registros.

La invocación es `POST /api/orchestration/swarmy/extensions/invoke` con JSON de esta forma (los identificadores de ejecución deben ser únicos):

```json
{
  "agentKey": "<agente habilitado>",
  "extensionId": "ext-valeria-youcom",
  "toolId": "you_search",
  "runId": "<runId único>",
  "requestId": "<requestId único>",
  "args": { "query": "<consulta de prueba autorizada>" },
  "humanApproved": false
}
```

La herramienta está declarada con permiso `read`; la autorización también requiere que la extensión esté asignada y habilitada para el agente y que la herramienta esté permitida por `allowedTools`. La invocación real realiza una llamada al proveedor y registra el resultado o error en Runs/`orchestratorEvents`. Por tanto, la reproducción de esa invocación no es una prueba sin efectos externos ni de solo lectura respecto del registro de auditoría.

La respuesta `OPERATOR_REQUIRED` confirma el rechazo de una sesión autenticada sin permiso de operador. Las rutas de Extensions aplican el mismo guard. No se modificaron asignaciones ni habilitaciones como parte de este cierre.

## Estado final de aceptación de Extensions

- **PASS:** descubrimiento en Soporte, B2B, Prospección y Marketing.
- **PASS:** autenticación de operador.
- **PASS:** ejecuciones reales de `you_search` en Prospección y Soporte; una devolvió cero resultados y otra tres.
- **PASS:** rechazo sin sesión en GET de descubrimiento y POST de invocación (HTTP 401 en ambas).
- **PASS:** rechazo de sesión autenticada no autorizada; `OPERATOR_REQUIRED` y el guard compartido confirman HTTP 403.
- **NO DEMOSTRADO:** OAuth / identidad delegada.
- **PENDIENTE:** vincular el evento de Soporte con tres resultados a su `runId`.
