# Servidor MCP de Venice AI (`mcp/venice`) - Swarmy S01

Servidor compatible con Model Context Protocol (JSON-RPC 2.0 sobre `stdio`) que expone herramientas validadas contra la especificación oficial de Venice AI (`https://docs.venice.ai/api-reference/api-spec`).

## Herramientas y Schemas Verificados

| Herramienta | Endpoint Oficial | Tipo | Validación de Schema |
|---|---|---|---|
| `venice_list_models` | `GET /api/v1/models` | Consulta pública (`[REAL]`) | `type` opcional (`all`, `image`, `video`, `text`). |
| `venice_estimate_cost` | `GET /api/v1/models?type=image` / `POST /api/v1/video/quote` | Cotización previa sin consumo de generación | `media_type` (`image`/`video`), `model` requerido, `width`/`height` (imagen) o `duration`/`aspect_ratio`/`resolution`/`audio` (video). |
| `venice_generate_image` | `POST /api/v1/image/generate` | Síncrono (`[MOCK]` sin saldo) | `prompt` (3-2000 chars), `model` requerido (ej. `flux-3-1-image`, `nano-banana-3`, `venice-sd35`), `width`/`height` (256-2048), `steps` (1-50), `format` (`webp`/`png`/`jpeg`). |
| `venice_queue_video` | `POST /api/v1/video/queue` | Asíncrono / encolado (`[MOCK]` sin saldo) | `prompt` (3-1500 chars), `model` requerido (ej. `seedance-2-0-text-to-video-basic`, `happywan`), `duration` (`5s`/`10s`/`15s`/`30s`), `aspect_ratio`, `resolution`. |
| `venice_retrieve_video` | `POST /api/v1/video/retrieve` | Polling / Recuperación (`[MOCK]` sin saldo) | `queue_id` y `model` requeridos para consultar estado y `download_url`. |

## Estado de Verificación y Presupuesto

- **Catálogo de modelos (`venice_list_models`):** Verificado en **`[REAL]`** contra `GET /api/v1/models` (55 modelos activos devueltos en vivo, sin requerir API key ni consumir saldo).
- **Estimación previa de costo (`venice_estimate_cost`):** Permite consultar o estimar el costo en créditos/USD antes de generar: consulta `model_spec.pricing` en `[REAL]` para modelos de imagen (ej. `flux-3-1-image`) y soporta cotización previa vía `POST /api/v1/video/quote` (`[MOCK]` etiquetado sin saldo real).
- **Generación de imagen y video (`venice_generate_image`, `venice_queue_video`, `venice_retrieve_video`):** Ejecutadas en modo **`[MOCK]`** (`VENICE_MCP_MODE=mock`) debido a que la cuenta de prueba cuenta con **0 créditos** (`venice.ai/settings/api`).
- **Seguridad:** No se exponen API keys en código, fixtures, logs ni reportes.

## Reproducción de Pruebas

### 1. Consulta real del catálogo (`[REAL]`, sin costo)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_list_models","arguments":{"type":"image"}}}' | node mcp/venice/server.mjs
```

### 2. Cotización previa de imagen en vivo (`[REAL]`, sin costo)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_estimate_cost","arguments":{"media_type":"image","model":"flux-3-1-image"}}}' | node mcp/venice/server.mjs
```

### 3. Batería automatizada (`[MOCK]` 6 escenarios)

```bash
node script/venice-mcp-check.mjs
```

### 4. Pasos para ejecución en `[REAL]` de imagen/video (cuando exista presupuesto/API key)

1. Generar una clave de tipo `INFERENCE` en `https://venice.ai/settings/api` en una cuenta con saldo.
2. Exportar `VENICE_API_KEY` y `VENICE_MCP_MODE=live` en la sesión local (nunca subir a Git).
3. Consultar presupuesto con `venice_estimate_cost` y luego invocar `venice_generate_image` con un ID real de `venice_list_models` (ej. `flux-3-1-image`), o `venice_queue_video` seguido de `venice_retrieve_video` con el `queue_id`.