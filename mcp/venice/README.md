# Servidor MCP de Venice AI (`mcp/venice`) — Swarmy S01

Servidor compatible con Model Context Protocol (JSON-RPC 2.0 sobre `stdio`) que expone herramientas validadas contra la especificación oficial de Venice AI (`https://docs.venice.ai/api-reference/api-spec`).

> **Estado en `main`: herramienta standalone.** Este servidor se ejecuta a demanda
> (`node mcp/venice/server.mjs`) y no está registrado como extensión ni cableado al worker
> de actividades. No participa en el runtime de Swarmy: integrarlo como capacidad requiere
> un adaptador MCP HTTP/stdio y la aprobación de escrituras externas. Ver
> `docs/QA-MARKETING-VENICE-S01.md`.

## Modalidad: mock por defecto, live explícito

| `VENICE_MCP_MODE` | Efecto |
|---|---|
| sin definir, vacío o `mock` | Las 5 herramientas responden en **`[MOCK]`** con resultados etiquetados. No hay tráfico a Venice AI ni consumo de crédito. |
| `live` | Las 5 herramientas consultan la API real. Las operaciones de generación (`venice_generate_image`, `venice_queue_video`) **consumen crédito** y crean trabajo en el proveedor. |

`VENICE_API_KEY` por sí sola **no** habilita el modo live: una clave presente sin
`VENICE_MCP_MODE=live` sigue devolviendo `[MOCK]` (cubierto por
`script/venice-mcp-check.mjs`). El modo se elige por variable de entorno en la sesión local;
nunca se versiona una clave.

Variables de entorno:

| Variable | Uso |
|---|---|
| `VENICE_MCP_MODE` | `live` habilita tráfico real; cualquier otro valor (o ausencia) mantiene mock. |
| `VENICE_API_KEY` | Clave de API de Venice para el MCP de medios. Distinta de `VENICE_INFERENCE_KEY`, que usa el proveedor de inferencia de texto del Dashboard (`convex/lib/venice.ts`). Se recomienda una clave por caso de uso y rotación independiente. |
| `VENICE_API_BASE_URL` | Opcional; por defecto `https://api.venice.ai/api/v1`. |

## Integración en Avril (G1–G5)

- **Registro:** `venice-mcp` en `convex/lib/extensionServers.ts` (stdio, servidor
  cerrado en código, proveedor `venice`, credencial `VENICE_API_KEY`). Se
  registra con `node script/register-venice-extension.mjs --session=… --actor=0x…`
  y se asigna explícitamente al agente `marketing`; no se autoasigna.
- **Cotización (G4):** `venice_estimate_cost` devuelve `cost_quote` normalizado
  (`amountUsd`, `currency: USD`, `expiresAt`, `quoteId`). El encolado de
  `venice_generate_image`/`venice_queue_video` exige aprobación humana y una
  cotización vigente; sin tope diario configurado no se autoriza.
- **Imagen (V2):** `venice_generate_image` devuelve `artifact` (base64 + mime +
  nombre). El worker lo sube a Convex Storage y el resultado solo conserva
  metadata; nunca se persiste base64 en actividad, chat ni contexto.
- **Video (V3):** `venice_queue_video` devuelve `queue_id`, `model` y
  `download_url`. El adaptador guarda la URL en `extensionJobs` y expone solo un
  `jobId`; `venice_retrieve_video` acepta `jobId` y el worker resuelve
  `queue_id`/`model`/URL en servidor. El retrieve es lectura: no reencola ni
  vuelve a cobrar. Vídeos > `VENICE_MAX_VIDEO_BYTES` (8 MB por defecto) se
  rechazan sin almacenar.
- **Artefactos (V4):** se guardan en `extensionArtifacts` con atribución
  organización/sesión/agente/actividad y retención (7 días por manifiesto).
  Cualquier agente autorizado de la organización puede listarlos/leerlos; la
  descarga pasa por la API autenticada, nunca por una URL interna en el modelo.
- **Credencial:** `VENICE_API_KEY` es administrada por Avril y no se versiona.
  Sin clave, el catálogo y la cotización de imagen siguen disponibles
  (`requiresCredential: false`), pero generación/queue quedan `blocked`.
  `VENICE_INFERENCE_KEY` es otra clave (texto) y no se usa aquí.

## Herramientas y Schemas Verificados

| Herramienta | Endpoint Oficial | Tipo | Validación de Schema |
|---|---|---|---|
| `venice_list_models` | `GET /api/v1/models` | Consulta pública (sin costo) | `type` opcional (`all`, `image`, `video`, `text`). |
| `venice_estimate_cost` | `GET /api/v1/models?type=image` / `POST /api/v1/video/quote` | Cotización previa sin consumo de generación | `media_type` (`image`/`video`), `model` requerido, `width`/`height` (imagen) o `duration`/`aspect_ratio`/`resolution`/`audio` (video). |
| `venice_generate_image` | `POST /api/v1/image/generate` | Síncrono (escritura externa; consume crédito en `live`) | `prompt` (3-2000 chars), `model` requerido (ej. `flux-3-1-image`, `nano-banana-3`, `venice-sd35`), `width`/`height` (256-2048), `steps` (1-50), `format` (`webp`/`png`/`jpeg`). |
| `venice_queue_video` | `POST /api/v1/video/queue` | Asíncrono / encolado (escritura externa; consume crédito en `live`) | `prompt` (3-1500 chars), `model` requerido (ej. `seedance-2-0-text-to-video-basic`, `happywan`), `duration` (`5s`/`10s`/`15s`/`30s`), `aspect_ratio`, `resolution`. |
| `venice_retrieve_video` | `POST /api/v1/video/retrieve` | Polling / Recuperación | `queue_id` y `model` requeridos para consultar estado y `download_url`. |

## Estado de Verificación y Presupuesto (histórico, 2026-12-10)

Verificación reportada por el autor en la rama `feat/s01-marketing-venice`:

- **Catálogo de modelos (`venice_list_models`):** verificado en **`[REAL]`** contra `GET /api/v1/models` (55 modelos activos devueltos en vivo, sin requerir API key ni consumir saldo).
- **Estimación previa de costo (`venice_estimate_cost`):** consulta `model_spec.pricing` en `[REAL]` para modelos de imagen (ej. `flux-3-1-image`) y soporta cotización previa vía `POST /api/v1/video/quote`.
- **Generación de imagen y video (`venice_generate_image`, `venice_queue_video`, `venice_retrieve_video`):** ejecutadas solo en modo **`[MOCK]`** porque la cuenta de prueba tenía **0 créditos** (`venice.ai/settings/api`). No se validó una generación real.
- **Seguridad:** no se exponen API keys en código, fixtures, logs ni reportes.

## Reproducción de Pruebas

### 1. Mock por defecto (sin red, sin costo)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_list_models","arguments":{"type":"image"}}}' | node mcp/venice/server.mjs
```

### 2. Catálogo real (`[REAL]`, sin costo, requiere modo live explícito)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_list_models","arguments":{"type":"image"}}}' | VENICE_MCP_MODE=live node mcp/venice/server.mjs
```

### 3. Cotización previa de imagen en vivo (`[REAL]`, sin costo)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_estimate_cost","arguments":{"media_type":"image","model":"flux-3-1-image"}}}' | VENICE_MCP_MODE=live node mcp/venice/server.mjs
```

### 4. Batería automatizada (7 escenarios en `[MOCK]`)

```bash
node script/venice-mcp-check.mjs
# equivalente
npm run venice:mcp:check
```

La batería valida `tools/list`, entrada válida y error de entrada, encolado y recuperación de video, cotización de imagen y video, y que `VENICE_API_KEY` sin `VENICE_MCP_MODE=live` no dispare generación real.

### 5. Pasos para ejecución en `[REAL]` de imagen/video (cuando exista presupuesto/API key)

1. Generar una clave de tipo `INFERENCE` en `https://venice.ai/settings/api` en una cuenta con saldo.
2. Exportar `VENICE_API_KEY` y `VENICE_MCP_MODE=live` en la sesión local (nunca subir a Git).
3. Consultar presupuesto con `venice_estimate_cost` y luego invocar `venice_generate_image` con un ID real de `venice_list_models` (ej. `flux-3-1-image`), o `venice_queue_video` seguido de `venice_retrieve_video` con el `queue_id`.

## Límites

- No escribe archivos, no ejecuta procesos ni registra cabeceras; solo hace `fetch` a la API de Venice.
- No está cableado al worker ni al modelo de extensiones: se invoca por `stdio` desde un cliente MCP.
- `venice_generate_image` y `venice_queue_video` son escrituras externas con costo; si en el futuro se cablean al worker, deben clasificarse como `write` con aprobación humana y, sin clave o modo live, quedar `blocked` (no simular).
