# @avril/harness-runtime

Kernel de turno portable y adaptadores de host (store local, modelos).

## Kernel

`runTurn(command, deps)` emite eventos y ejecuta:

1. `StorePort.getSession` / `listMessages` / `appendMessage` (usuario)
2. contexto base: system + historial + mensaje
3. `TurnBudget.reserve` antes de cada inferencia
4. `ModelPort.call` (con tools nativas)
5. `ToolPort.describe/execute`; escrituras requieren `policy.allowWrites`
6. `StorePort.writeCheckpoint` tras cada paso
7. `AuditPort.append` (metadata-only) y `ProvenancePort.record` (unidades)
8. cierre con `TurnBudget.summary()`

El kernel **no** decide aprobaciones fuera de "escritura rechazada sin
`allowWrites`", **no** valida esquemas (eso es del `ToolPort`) y **no** lleva el
ledger de misiones (eso es del store). Esas fronteras son deliberadas.

## Store local

`JsonStore.open(path)` implementa `StorePort` con un JSON atómico. `path = null`
da un store en memoria para pruebas. **No** es el store de producción: el
adaptador Convex vive en la app y se valida en entorno aislado.

## CLI (P3)

```bash
npm run avril -- run --fake --message "hola" --session s1
npm run avril -- doctor
```

- `run --fake` usa un modelo determinista (sin red ni costo).
- Sin `--fake`, requiere `AVRIL_MODEL_BASE_URL|INFERENCE_BASE_URL`,
  `AVRIL_MODEL_API_KEY|INFERENCE_API_KEY` y `AVRIL_MODEL|INFERENCE_MODEL`.
- Estado local en `AVRIL_HOME/state.json` (por defecto `~/.avril`).
- Tools del CLI: `echo`, `now` (lectura) y `write_note` (escritura, rechazada
  sin `policy.allowWrites`).

El adaptador OpenAI-compatible vive en `src/models/openaiCompatible.ts`; no se
ejecuta en pruebas (fetch inyectable, sin llamadas reales).

## Pruebas

```bash
npm run runtime:test   # 8/8: kernel (5) + CLI (3)
```

Cubren: turno simple con provenance/auditoría, loop de tool con checkpoint,
escritura sin aprobación rechazada, parada por presupuesto del turno,
persistencia/reapertura del `JsonStore`, ejecución de CLI y errores de
configuración.

## Pendiente fuera de P2/P3

- Adaptador Convex (`StorePort`) y paridad de golden traces contra `route.ts`.
- `avril chat`, `avril replay` y persistencia de auditoría/provenance en CLI.
- Idempotencia de turno (la aporta el store de producción).


## Imagen / self-host (P8 slice)

```bash
docker build -f packages/harness-runtime/Dockerfile -t avril-harness .
docker run --rm -v "$PWD/.avril:/data" avril-harness help
docker run --rm -p 8787:8787 -e AVRIL_API_TOKEN=secret avril-harness serve --fake --port 8787
```

La imagen solo incluye `packages/` (el runtime no depende de Next ni de Convex
para el modo local). El estado local queda en `/data` (`AVRIL_HOME`).
Para modo conectado a Convex se usa la app; esta imagen es el arranque
self-host/local.


## Proveedor NVIDIA NIM (pruebas funcionales)

El CLI lee `.env.local` (ignorado por git) al ejecutarse como entrypoint. Variables
usadas, en este orden:

```sh
AVRIL_MODEL_BASE_URL=https://integrate.api.nvidia.com/v1
AVRIL_MODEL=thinkingmachines/inkling-2-mini # tool calling verificado
NVIDIA_API_KEY=nvapi-...                  # o AVRIL_MODEL_API_KEY
```

No hay fallback a proveedores de pago: el CLI usa ese `baseUrl`/`model` y la key
declarada. Con RootRouter instalado (`npm i rootrouter`) la recuperación de
memoria histórica se activa automáticamente; sin él degrada.

```bash
node --experimental-strip-types packages/harness-runtime/src/cli.ts run \
  --message "hola" --tools echo --session demo
node --experimental-strip-types packages/harness-runtime/src/cli.ts chat
```


## Actividad en tiempo real

`run` y `chat` imprimen en stderr, a partir de los eventos del kernel:

- contexto y memoria recuperada (recuerdos + tokens ensamblados);
- espera de inferencia con proveedor, modelo y tiempo transcurrido;
- ejecución de tools;
- persistencia del resultado;
- total de tiempo y de tokens.

Flags: `--timeout-ms` (límite del turno, por defecto 120000), `--inference-timeout-ms`
(por defecto 60000, o `AVRIL_INFERENCE_TIMEOUT_MS`). Ctrl+C cancela el turno en
curso y devuelve el control al prompt en `chat`. El adaptador reintenta de forma
acotada 408/409/425/429/5xx, timeout y errores de red (máximo 3 intentos).


## CLI conectado al Dashboard

El CLI puede operar contra una organización autorizada usando el mismo kernel del
Dashboard (`/api/harness/turn`), sin duplicar store ni tools:

```bash
avril orgs
avril sessions --org <organizationId>
avril agents --org <organizationId> --session <sessionId>
avril chat --backend convex --org <organizationId> --session <sessionId>
avril run  --backend convex --org <organizationId> --session <sessionId> \
  --message "Usa get_company_blueprint y dime..." --tools get_company_blueprint
```

Requisitos en `.env.local` (no versionado): `DASHBOARD_APP_TOKEN` (o `--token`),
`AVRIL_WALLET` (o `--wallet`), `NEXT_PUBLIC_APP_URL`/`AVRIL_API_URL` (o `--api-url`).
La sesión debe existir y pertenecer a la organización; el agente debe pertenecer a
la sesión. Las tools pedidas se validan contra el rol/arnés del agente.


### Crear una sesión desde el CLI

```bash
avril sessions --org <organizationId> --wallet 0x... --new --name "Mi sesión" --purpose "Objetivo"
```

El comando valida membresía y rol (`operator+`) y crea la sesión con el orquestador
nativo `swarm-strategy` usando el flujo existente de `sessions:createSessionFromScratchServer`.
