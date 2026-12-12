# S01 Extensions â€” cierre de validaciÃ³n

Estado al 11 de diciembre de 2026: ver la [matriz final B2B / Action Gateway](./B2B_ACTION_GATEWAY_CLOSEOUT.md#matriz-final-de-criterios), fuente Ãºnica del estado.

## Entorno

- Deployment Convex: `next-ox-775`
- Tenant: `AVRIL_STAGING_TENANT`
- Workspace: `ws_staging_01`
- Alcance: evidencia de Extensions en staging. No se incluyen credenciales, cookies ni datos privados.

## Resultados demostrados

| Criterio | Estado | Evidencia registrada |
|---|---|---|
| Descubrimiento de Extensions | **PASS real** | El GET de descubrimiento respondiÃ³ correctamente en Soporte, B2B, ProspecciÃ³n y Marketing. |
| AutenticaciÃ³n de operador | **PASS real** | La sesiÃ³n utilizada fue reconocida como operador autorizado. |
| InvocaciÃ³n real de You.com `you_search` | **PASS real â€” ejecuciÃ³n** | Hay eventos reales `tool.call.completed` en ProspecciÃ³n y Soporte, ambos HTTP 200 e `isMock: false`. |
| Respuesta de You.com en ProspecciÃ³n | **PASS real â€” respuesta recibida** | `results` vacÃ­o; 1510 ms. Run indicado en el registro de texto: `run_chat_m97avpt8qpfke4yjbd2xfbytqn8j4t24`. |
| Respuesta de You.com en Soporte | **PASS real â€” respuesta recibida** | Tres entradas en `results`; 1843 ms. La captura muestra los tÃ­tulos EES - Foreign exchange market, DÃ³lar hoy en MÃ©xico y Tasa, grÃ¡fico y noticias en vivo de USD/MXN. La captura no muestra el `runId`. |
| Rechazo sin sesiÃ³n en descubrimiento | **PASS real** | `GET /api/orchestration/swarmy/extensions?agentKey=orchestrator` respondiÃ³ HTTP 401. |
| Rechazo sin sesiÃ³n en invocaciÃ³n | **PASS real** | `POST /api/orchestration/swarmy/extensions/invoke` sin credenciales y con `{}` respondiÃ³ HTTP 401. |

La consulta directa de actividades desde PowerShell tambiÃ©n respondiÃ³ HTTP 401 porque no llevaba sesiÃ³n autenticada. El detalle de `account_qualification` se revisÃ³ en la interfaz Runs; ese 401 no demuestra que falte el resultado ni lo sustituye.

## Lectura correcta de los resultados

La llamada de ProspecciÃ³n completÃ³ el transporte y devolviÃ³ `{"results":[]}`. No produjo resultados de bÃºsqueda.

La llamada de Soporte sÃ­ devolviÃ³ tres resultados. Se registra el contenido observado, sin afirmar una evaluaciÃ³n independiente de su utilidad. La evidencia disponible de esta llamada no incluye su `runId`, por lo que su evento no puede enlazarse a un Run concreto desde este documento.

## Pendiente o no demostrado

| Criterio | Estado | Detalle |
|---|---|---|
| Rechazo de sesiÃ³n autenticada sin permisos de operador | **PASS real â€” OPERATOR_REQUIRED** | La sesiÃ³n vÃ¡lida sin permiso recibiÃ³ OPERATOR_REQUIRED en el guard de operador. No se capturÃ³ una respuesta HTTP 403 directa de GET /extensions; ese estado se infiere del guard/ruta, no se presenta como captura directa. |
| OAuth / identidad delegada del proveedor | **NO VERIFICABLE** | Las ejecuciones You.com usaron credentialRef NONE y no validan OAuth. |
| Referencia del evento de Soporte a Runs | **PENDIENTE** | La captura del evento con tres resultados no muestra `runId`. |

## Contrato y reproducciÃ³n

El descubrimiento es `GET /api/orchestration/swarmy/extensions?agentKey=<agentKey>`. Requiere una sesiÃ³n del Dashboard reconocida como operador o el mecanismo de operador configurado en el servidor. Devuelve las extensiones del workspace y su estado para el agente. El GET consulta Convex sin cambiar registros.

La invocaciÃ³n es `POST /api/orchestration/swarmy/extensions/invoke` con JSON de esta forma (los identificadores de ejecuciÃ³n deben ser Ãºnicos):

```json
{
  "agentKey": "<agente habilitado>",
  "extensionId": "ext-valeria-youcom",
  "toolId": "you_search",
  "runId": "<runId Ãºnico>",
  "requestId": "<requestId Ãºnico>",
  "args": { "query": "<consulta de prueba autorizada>" },
  "humanApproved": false
}
```

La herramienta estÃ¡ declarada con permiso `read`; la autorizaciÃ³n tambiÃ©n requiere que la extensiÃ³n estÃ© asignada y habilitada para el agente y que la herramienta estÃ© permitida por `allowedTools`. La invocaciÃ³n real realiza una llamada al proveedor y registra el resultado o error en Runs/`orchestratorEvents`. Por tanto, la reproducciÃ³n de esa invocaciÃ³n no es una prueba sin efectos externos ni de solo lectura respecto del registro de auditorÃ­a.

La respuesta `OPERATOR_REQUIRED` confirma el rechazo de una sesiÃ³n autenticada sin permiso de operador. Las rutas de Extensions aplican el mismo guard. No se modificaron asignaciones ni habilitaciones como parte de este cierre.

## Estado final de aceptaciÃ³n de Extensions

- **PASS real:** descubrimiento en Soporte, B2B, ProspecciÃ³n y Marketing.
- **PASS real:** autenticaciÃ³n de operador.
- **PASS real:** ejecuciones reales de `you_search` en ProspecciÃ³n y Soporte; una devolviÃ³ cero resultados y otra tres.
- **PASS real:** rechazo sin sesiÃ³n en GET de descubrimiento y POST de invocaciÃ³n (HTTP 401 en ambas).
- **PASS real — rechazo del guard:** la sesión autenticada sin permiso recibió `OPERATOR_REQUIRED`. No se capturó HTTP 403 directamente desde GET `/extensions`.
- **NO VERIFICABLE:** OAuth / identidad delegada.
- **PENDIENTE:** vincular el evento de Soporte con tres resultados a su `runId`.
