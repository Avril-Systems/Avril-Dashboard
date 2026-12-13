# Reporte de Cierre — Marketing, Venice AI MCP y Contenido (Swarmy S01)

- **Responsable:** Ivan Contreras Martinez
- **Fecha original:** 2026-12-10
- **Integrado en `main`:** 2026-12-13 (solo código/documentación; sin despliegue)
- **Rama de origen:** `feat/s01-marketing-venice` @ `560f2bd` (fork `ivancontreras-m`, PR #12)
- **Commits de referencia:** `df3c0ae`, `33c3ff0`, `1379222`, `2795f42`, `560f2bd`

> **Actualización 2026-12-13 (V1–V4):** Venice quedó registrado como capacidad
> stdio (`venice-mcp`), asignado a Marketing y conectado a cotización,
> aprobación, reserva, liquidación y artefactos de G1–G5. Estado, pruebas y
> bloqueos vigentes en `docs/VENICE-V1-V4-MATRIX.md`. La generación real de
> pago sigue pendiente de `VENICE_API_KEY` y autorización explícita.

> **Alcance de la integración (2026-12-13).** Las filas 1-3 (Marketing y `site_audit`)
> ya vivían en `main`. Las filas 4-5 y la parte Venice de las filas 6 y Opt ahora sí
> quedan integradas como **herramienta standalone**: `mcp/venice/` y
> `script/venice-mcp-check.mjs` forman parte de este árbol y se ejecutan a demanda.
> **No** se cablean al worker ni al modelo de extensiones, y **no** se integró
> `ivan/feat/s01-tools` (PR #9). El servidor queda con **mock por defecto y live
> explícito** (`VENICE_MCP_MODE=live`); `VENICE_API_KEY` por sí sola no habilita
> tráfico real ni consumo de crédito.

## Matriz de Criterios de Aceptacion (PASS / FAIL / BLOQUEADO)

| # | Criterio de Aceptacion | Estado | Evidencia y Pasos de Reproduccion |
|---|---|---|---|
| 1 | **README versionado** explica contrato, briefing, etapas, proveedor, dependencias, entradas/salidas y ejecucion de Marketing. | **PASS** | `harness/original/marketing/README.md` (commit `df3c0ae`, ya en `main`). Validacion de contratos: `node script/harness-activities-check.mjs`. |
| 2 | **`site_audit`**: URL publica autorizada produce diagnostico con URL consultada, hallazgos y estado real visible en Team/Runs. | **PASS** | Ejecutado en `/agents/swarmy` (`run_marketing_mxfkh3dw_bnocxn`, `act_mxfkh3dw_bnocxn`, `isMock: false`, estado `COMPLETADO`) sobre `https://avril.systems/` (HTTP 200, score 65, 249 palabras, 4 hallazgos). Evidencia reportada por el autor el 2026-12-10. |
| 3 | **`marketing_campaign`**: briefing propio y prueba reproducible con resultado esperado; con autorizacion de inferencia, mostrar materiales y reporte real sin publicar. | **PASS** | Ejecutado con autorizacion usando `harness/original/marketing/briefing_swarmy_s01.json` y `NVIDIA_API_KEY` en el worker (`run_marketing_mxi5bi39_9yh625`, `act_mxi5bi39_9yh625`, estado `COMPLETADO`, `ORIGINAL`, `REAL`, modelo `nvidia/nemotron-3.5-lightning-30b-a3b`, 1 pieza generada `post_20261210_164638.md`, sin publicar). Fixture validada por `npm run marketing:fixture:check`. |
| 4 | **Venice MCP — schemas, cotizacion y modelos:** herramientas de imagen/video y estimacion previa de costo con schemas y modelos verificados contra la API; no exponer claves ni inventar capacidades. | **PASS** | `mcp/venice/server.mjs` y `mcp/venice/README.md` integrados como herramienta **standalone**. Catalogo re-verificado en local el 2026-12-13: `GET /api/v1/models?type=image` devolvio **54 modelos** en `[REAL]` sin API key, y `venice_estimate_cost` (modelo `venice-sd35`) devolvio `pricing.generation.usd = 0.01` sin consumir creditos. Endpoints oficiales: `POST /api/v1/image/generate`, `POST /api/v1/video/queue`, `POST /api/v1/video/retrieve`, `POST /api/v1/video/quote`. Sin claves en el repo. |
| 5 | **Venice MCP — validacion y pruebas:** comprobar input valido, error de input, estimacion previa y recuperacion/estado del resultado segun API; si no hay presupuesto, pruebas mock etiquetadas y pasos para prueba real. | **PASS** | `npm run venice:mcp:check` (`7/7`): `tools/list`, imagen valida `mock_completed`, error de input `INVALID_INPUT`, `venice_queue_video`, `venice_retrieve_video`, `venice_estimate_cost` imagen/video y guardia de mock por defecto (`VENICE_API_KEY` presente sin `VENICE_MCP_MODE=live` sigue en `[MOCK]`). La generacion real de imagen/video **no** se ejecuto (cuenta de prueba con 0 creditos); pasos y variables documentados en `mcp/venice/README.md`. |
| 6 | **Entrega:** links a codigo/documentacion y matriz PASS/FAIL/BLOQUEADO; no publicar contenido ni consumir inferencia sin autorizacion. | **PASS** | Codigo y docs en `main`: `mcp/venice/README.md`, `mcp/venice/server.mjs`, `script/venice-mcp-check.mjs`, `docs/QA-MARKETING-VENICE-S01.md`, `docs/Specs/AVRIL-SWARMY-S01.md`. Sin publicacion externa ni consumo de inferencia en la integracion. |
| Opt | **Flujo de contenido:** fuente real -> briefing -> borrador -> recurso visual -> aprobacion humana. | **PASS** | Demostrado sin motor nuevo ni publicacion externa: (1) fuente real `site_audit` sobre `avril.systems` (`run_marketing_mxfkh3dw_bnocxn`), (2) briefing `briefing_swarmy_s01.json`, (3) borrador `post_20261210_164638.md` (`run_marketing_mxi5bi39_9yh625`), (4) recurso visual con cotizacion `[REAL]` via `venice_estimate_cost` y generacion validada solo en `[MOCK]` (`venice_generate_image`, 0 creditos), y (5) retencion obligatoria para revision y aprobacion humana antes de publicar. |

## Verificacion local de la integracion (2026-12-13)

```bash
npm run venice:mcp:check        # 7/7 en [MOCK]
npm run typecheck
npm run build
```

Chequeos manuales sin costo, con modo live explícito:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_list_models","arguments":{"type":"image"}}}' \
  | VENICE_MCP_MODE=live node mcp/venice/server.mjs

echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_estimate_cost","arguments":{"media_type":"image","model":"venice-sd35"}}}' \
  | VENICE_MCP_MODE=live node mcp/venice/server.mjs
```

## Limites de la integracion

- Venice **no** esta registrado como extension ni cableado al worker; sus herramientas
  son de escritura externa con costo y requeririan aprobacion humana y clasificacion
  `write` antes de conectarse.
- El MCP es `stdio`; el modelo de extensiones de `main` ejecuta MCP HTTP(S), por lo que
  conectarlo exigiria un adaptador (decision de arquitectura pendiente).
- `VENICE_API_KEY` (medios) y `VENICE_INFERENCE_KEY` (inferencia de texto,
  `convex/lib/venice.ts`) son claves distintas; se documenta la separacion y se
  recomienda rotacion independiente.
- No se integro `ivan/feat/s01-tools` (PR #9) ni el stack S01 antiguo.

## Declaracion de Gobernanza

- No se desplego ningun cambio a produccion ni se modifico Convex, Vercel o el worker.
- No se publico contenido en redes sociales ni se ejecutaron acciones externas.
- No se incluyeron credenciales, tokens ni datos sensibles en commits, documentacion ni Trello.
