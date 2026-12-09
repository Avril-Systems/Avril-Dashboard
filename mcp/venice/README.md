# Servidor MCP de Venice AI (`mcp/venice`) ? Swarmy S01

Servidor compatible con Model Context Protocol (JSON-RPC 2.0 sobre `stdio`) que expone herramientas validadas contra la especificacion oficial de Venice AI (`https://docs.venice.ai/api-reference/api-spec`).

## Herramientas y Schemas Verificados

| Herramienta | Endpoint Oficial | Tipo | Validacion de Schema |
|---|---|---|---|
| `venice_list_models` | `GET /api/v1/models` | Consulta publica (`[REAL]`) | `type` opcional (`all`, `image`, `video`, `text`). |
| `venice_generate_image` | `POST /api/v1/image/generate` | Sincrono (`[MOCK]` sin saldo) | `prompt` (3-2000 chars), `model` requerido (ej. `flux-3-1-image`, `nano-banana-3`, `venice-sd35`), `width`/`height` (256-2048), `steps` (1-50), `format` (`webp`/`png`/`jpeg`). |
| `venice_queue_video` | `POST /api/v1/video/queue` | Asincrono / encolado (`[MOCK]` sin saldo) | `prompt` (3-1500 chars), `model` requerido (ej. `seedance-2-0-text-to-video-basic`, `happywan`), `duration` (`5s`/`10s`/`15s`/`30s`), `aspect_ratio`, `resolution`. |
| `venice_retrieve_video` | `POST /api/v1/video/retrieve` | Polling / Recuperacion (`[MOCK]` sin saldo) | `queue_id` y `model` requeridos para consultar estado y `download_url`. |

## Estado de Verificacion y Presupuesto

- **Catalogo de modelos (`venice_list_models`):** Verificado en **`[REAL]`** contra `GET /api/v1/models?type=image` (55 modelos de imagen activos devueltos en vivo, sin requerir API key ni consumir saldo).
- **Generacion de imagen y video (`venice_generate_image`, `venice_queue_video`, `venice_retrieve_video`):** Ejecutadas en modo **`[MOCK]`** (`VENICE_MCP_MODE=mock`) debido a que la cuenta de prueba cuenta con **0 creditos** (`venice.ai/settings/api`).
- **Seguridad:** No se exponen API keys en codigo, fixtures, logs ni reportes.

## Reproduccion de Pruebas

### 1. Consulta real del catalogo (`[REAL]`, sin costo)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"venice_list_models","arguments":{"type":"image"}}}' | node mcp/venice/server.mjs
```

### 2. Bateria automatizada (`[MOCK]` ? 4 escenarios)

```bash
node script/venice-mcp-check.mjs
```

### 3. Pasos para ejecucion en `[REAL]` de imagen/video (cuando exista presupuesto/API key)

1. Generar una clave de tipo `INFERENCE` en `https://venice.ai/settings/api` en una cuenta con saldo.
2. Exportar `VENICE_API_KEY` y `VENICE_MCP_MODE=live` en la sesion local (nunca subir a Git).
3. Invocar `venice_generate_image` con un ID real de `venice_list_models` (ej. `flux-3-1-image`), o `venice_queue_video` seguido de `venice_retrieve_video` con el `queue_id`.
