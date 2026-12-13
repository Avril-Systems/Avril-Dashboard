# Venice AI — integración funcional V1–V4

**Fecha:** 2026-12-13 · **Rama:** `main` · **Estado:** V1–V4 implementadas y validadas con servidor mock/fixture; generación real de pago pendiente de autorización y `VENICE_API_KEY`.

## Capacidades

| Fase | Capacidad | Estado | Evidencia |
|---|---|---|---|
| V1 | Registro de Venice (`venice-mcp`, stdio allowlisted) y asignación explícita a `marketing` | **Funcional** | `script/register-venice-extension.mjs`; `extensionId` en dev. |
| V1 | Descubrimiento de modelos (`venice_list_models`) sin credencial | **Funcional** | 54 modelos imagen en vivo; actividad `completed` por worker. |
| V2 | Cotización de imagen (`cost_quote` USD, TTL 10 min) | **Funcional** | `venice-sd35` 1024² → **USD 0.01** (catálogo real). |
| V2 | Generación de imagen con aprobación, reserva y liquidación | **Funcional en mock**; real bloqueada sin clave | `venice-mock-e2e` 8/8; artefacto PNG 68 B, costo estimado/liquidado 0.01. |
| V3 | Queue de video con cotización/aprobación/reserva | **Funcional en mock**; real bloqueada sin clave | `venice-mock-e2e`; `jobId` interno, sin `download_url` en resultado. |
| V3 | Recuperación asíncrona sin reencolar | **Funcional** | `extensions-async-jobs-e2e` 4/4; segundo retrieve no crea queue. |
| V4 | Artefactos en Convex Storage (imagen/video), metadata, retención | **Funcional** | `extensions-artifacts-e2e` 10/10; `venice-mock-e2e` con vídeo. |
| V4 | Visualización/descarga/reutilización | **Funcional** | API autenticada + tools `list_extension_artifacts`/`get_extension_artifact`; aislamiento por organización. |
| G4 | Reservas inciertas y sobrecostos visibles en Runs | **Funcional** | `toExtensionRunView` + UI; no se liberan automáticamente. |
| — | Credencial administrada por Avril | **Pendiente de provisión** | `VENICE_API_KEY` ausente; generación/queue quedan `blocked`. |

## Corrección 2026-12-13 — media_type de la cotización

`quote_extension_action` proyectaba solo `quoteArgKeys` y omitía `media_type`,
que `venice_estimate_cost` exige. La actividad de producción
`act_mxlzd643_cflbwd` falló con `media_type es obligatorio`. Ahora los args
estáticos de la cotización (`quoteArgs: { media_type }`) viven en el registro
de la tool metered y los añade el servidor al construir la cotización; el
modelo no puede sobrescribirlos. Una cotización de imagen queda vinculada a
`venice_generate_image` y no autoriza `venice_queue_video`
(`quote_operation_mismatch`). El e2e ya no inyecta `media_type` a mano.

## Flujo de cotización y propuesta (2026-12-13b)

El modelo ya **no reconstruye** la operación cotizada:

1. `quote_extension_action` cotiza y guarda en la actividad el input exacto
   (`quoteForArgsCanonical`) y la operación (`quoteForToolId`).
2. `propose_extension_action` solo recibe `quoteActivityId`.
3. `createExtensionProposalFromQuoteServer` valida cotización, capacidad,
   asignación y args, y crea la propuesta con los args guardados.
4. La tarjeta muestra la operación exacta. Si el usuario cambia parámetros,
   debe cotizar de nuevo.
5. El encolado G4 sigue validando cotización/args de forma estricta.
6. Los errores de Convex se propagan con `code/message` (`convexErrorMessage`),
   sin request IDs ni stack.

## Contrato operativo

- **Cotización:** `venice_estimate_cost` devuelve `cost_quote`; el encolado metered exige `approvalProposalId` + `quoteActivityId`. La cotización se revalida (vigencia, args canónicos, tool/operación).
- **Imagen:** `venice_generate_image` devuelve `artifact`; el worker sube a Storage y persiste solo metadata.
- **Video:** `venice_queue_video` devuelve `queue_id`/`model`/`download_url`; el adaptador guarda la URL en `extensionJobs` y expone `jobId`. `venice_retrieve_video` acepta `jobId`; el retrieve es lectura y no reencola.
- **Límites:** vídeo ≤ 8 MB (`VENICE_MAX_VIDEO_BYTES`), artefacto ≤ 10 MB, retención 7 días (manifiesto), tope diario 5 USD (dev).
- **Credenciales:** `VENICE_API_KEY` solo en el proceso del worker; `VENICE_INFERENCE_KEY` (texto) no se usa. `requiresCredential: false` solo para catálogo y cotización pública.

## Pruebas ejecutadas

| Suite | Resultado |
|---|---|
| `extensions:check` | 65/65 |
| `agents:check` | 58/58 |
| `extensions-cost-check` (dev) | 11/11 |
| `extensions-artifacts-e2e` (dev) | 10/10 |
| `extensions-async-jobs-e2e` (dev) | 4/4 |
| `venice-mock-e2e` (dev, mock explícito) | 8/8 |
| `extensions-write-check` (dev) | 8/8 |
| `extensions-e2e-check` (dev) | 12/12 |
| `typecheck` app + convex | OK |
| `npm run build` | OK |

## Bloqueos y límites conocidos

1. **Sin `VENICE_API_KEY`:** no se ejecutó ninguna generación real ni pago. La cotización real de imagen está disponible y la generación queda `blocked` por credencial.
2. **Costo real del proveedor:** Venice no reporta costo por generación en las respuestas usadas; la liquidación usa el cotizado (`costSource: estimated`) hasta conciliar con *billing usage*.
3. **Vídeo real:** no se validó el path binario/`download_url` real ni el límite de 8 MB contra un vídeo pagado; sí el flujo queue→job→retrieve con mock y el límite en código.
4. **Chat HTTP de extremo a extremo:** se validó el contrato (propuesta/claim/ejecución/worker/Runs/artefacto) por debajo de la ruta, no la petición HTTP del chat con sesión de wallet.
5. **Costo por organización/proveedor:** el tope es por capacidad/servicio (`config.maxDailyUsd`) y global opcional por proveedor; no hay wallet único por organización.
6. **Reconciliación de reservas inciertas:** visible en Runs y no se libera automáticamente; no hay acción de resolución en UI.
7. Sin Stripe, recargas, venta de créditos ni despliegue a producción.
