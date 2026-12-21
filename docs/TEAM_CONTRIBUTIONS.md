# Contribuciones del equipo S01 — trazabilidad

**Fecha:** 2026-12-04
**Rama de referencia:** `feat/dashboard-consolidation`
**Alcance:** este documento solo documenta. No se hicieron merges, reimplementaciones ni cambios funcionales.

> **Actualización 2026-12-10:** se recuperó selectivamente la observabilidad de
> ejecuciones de capacidad (`provider`, `errorKind`, `errorSource`, `rpcCode`,
> `requestId`), la normalización de errores, el backoff 429 y las pruebas de vista
> de PR #8/#10. El resto del inventario sigue vigente. Detalle en
> `docs/KEVIN_S01_RECOVERY.md`.
>
> **Actualización 2026-12-13 (fase 1 de consolidación):** se recuperó la documentación
> final de las cuatro entregas, se preservaron los README originales de los arneses, se
> corrigió el contador de estados del worker y se añadieron dos pruebas de regresión. No se
> mergearon ramas antiguas, no se recuperó el stack S01 (`swarmyExtensions`,
> `sharedMcp*`, `AgentNodeDetail`, rutas `/swarmy/extensions`). La infraestructura
> OAuth de DigitalOcean se reconstruyó y se reutilizó para Google; el flujo
> **per-client DO quedó archivado**. Venice MCP quedó fuera en esa fase y se integró
> después (2026-12-13) como **herramienta standalone**, sin cablear al worker. Detalle en
> las secciones 10 y 11.

La integración no fue un merge literal de los PR. En varios casos se conservó el código original; en otros se reimplementó la funcionalidad sobre la arquitectura actual (Convex + worker + extensiones nativas). Esta es la trazabilidad de qué queda de cada aporte.

---

## 1. Resumen por PR

| PR | Autor | Aporte principal | Estado actual |
|---|---|---|---|
| **#6** | Valeria Ramírez | Cliente MCP mínimo y ejecutor compartido de You.com Free | **Parcial.** `mcpClient.ts` y sus tests se conservan íntegros; los ejecutores compartidos fueron sustituidos por el worker actual. |
| **#7** | Alejandro Vargas | Registro de extensiones, asignaciones por agente y puente MCP/tools | **Reimplementado.** La funcionalidad vive en `convex/extensions.ts` y rutas propias; su código original no se merged. |
| **#8** | Kevin Muñoz | Detalle de nodo, extensiones y Runs en Agent Office | **Parcial.** La consola de Runs y la lógica de handoff se conservan; el panel de extensiones actual es una versión reducida, no su `AgentNodeDetail`. |
| **#9** | Iván Contreras | MCP Fetch/Filesystem read-only (`fetch_url`, `fs_list`, `fs_read`) | **Descartado como código; idea reimplementada.** Solo `fetch_url` nativo sobrevive. No hay filesystem MCP. |
| **#10** | Alejandro Vargas | Ejecutor MCP compartido, tools bridge, dry-run y parsing de tool JSON | **Parcial.** El cliente MCP de Valeria se conserva; la invocación se reimplementó; dry-run y parsing fuera de bloques se descartaron. |

---

## 2. PR #6 — Valeria: cliente MCP

### Conservado íntegramente

- `src/lib/mcpClient.ts` — **idéntico** al de PR #10/PR #6 (blob `7b3a0e3d`). No se tocó.
- `script/mcp-client-check.mjs` — idéntico (blob `f9cd8f8d`).
- `script/mcp-client-tests.mjs` — idéntico (blob `0db35589`).

El cliente es el transporte MCP Streamable HTTP que usa hoy el Dashboard para descubrir tools de You.com Free y para `list_extension_tools`. También lo usa el worker de extensiones.

### Reemplazado

- `src/lib/sharedMcpExecutor.ts` y `src/lib/sharedMcpToolExecutor.ts` no se conservaron. La ejecución compartida se resolvió con:
  - `convex/extensions.ts` (autorización/cola),
  - `script/harness-activity-adapters.mjs` → `runExtensionInvocation`,
  - `src/lib/mcpClient.ts` como transporte.
- `src/types/server-only.d.ts` no forma parte del árbol actual.

### Contribución adicional de Valeria

No viene de un PR de backend, pero es trabajo original conservado: el **arnés B2B** está vendorizado en `harness/original/b2b/` y se ejecuta como `b2b_intake_original` mediante `script/harness-original-adapters.mjs`.

---

## 3. PR #7 — Alejandro: backend de extensiones

### Funcionalidad reimplementada

La capacidad existe, pero **no con sus archivos originales**. La versión actual es una implementación Convex-native:

| Funcionalidad del PR #7 | Implementación actual |
|---|---|
| Registro de extensiones / allowlist | `convex/extensions.ts`, `convex/lib/extensionPolicy.ts` |
| Asignación extensión → agente y toggle | `convex/extensions.ts`, `app/api/orchestration/extensions/*` |
| Autorización por rol/scope | `convex/lib/extensionAccess.ts` |
| Puente MCP/tools | `mcpClient.ts`, `runExtensionInvocation`, `invoke_extension` |
| Catálogo de extensiones por workspace | tablas `extensions` y `agentExtensionAssignments` en `convex/schema.ts` |

### Código original no conservado

- `src/lib/swarmyExtensions.ts`
- `app/api/orchestration/swarmy/extensions/route.ts`
- `app/api/orchestration/swarmy/extensions/invoke/route.ts`
- `script/s01-extensions-check.mjs`
- `docs/SWARMY-S01-BACKEND.md`
- El seeding `DEFAULT_W46_EXTENSIONS` / `seedDefaultW46Extensions`.

Se descartaron deliberadamente el contrato de ejecutor global (`registerSharedMcpExecutor`) y las rutas `/swarmy/*`: la autorización y la cola viven ahora en Convex y en el worker existente.

---

## 4. PR #8 — Kevin: extensiones y Runs en el Dashboard

### Código original conservado

Coinciden byte a byte con PR #8:

- `src/lib/swarmyRuns.ts` (blob `bbb0a958`) — agrupación/estado de runs.
- `src/lib/handoffChain.ts` (blob `ed8f4a77`) — cadena de handoff, pausa/stop y estados.
- `script/swarmy-runs-check.mjs` (blob `a236ace3`).
- `app/(app)/agents/swarmy/page.tsx` (blob `db47f24d`) — consola de Runs.
- `src/components/office/SwarmyPanels.tsx` (blob `e8e97884`) — paneles de runs/handoff.

Estas piezas siguen alimentando la vista **Runs** de Office y la consola `/agents/swarmy`.

### Parcial / reimplementado

- El panel actual `src/components/office/AgentExtensionsPanel.tsx` reconoce explícitamente estar basado en el detalle de nodo de Kevin, pero es una versión reducida:
  - **sí**: pestañas Capacidades / Ejecuciones / Contrato, botón Habilitar/Deshabilitar, ejecuciones por agente;
  - **sí desde 2026-12-10**: `provider`, `errorKind`, `errorSource`, `rpcCode`, `requestId` y normalización de errores (recuperado de PR #8/#10);
  - **no**: el ejemplo simulado de Runs.
- Está en **Office → Team → seleccionar agente**, no como pestaña principal.

### Descartado

- `src/components/office/AgentNodeDetail.tsx`
- `src/lib/agentExtensionsView.ts`
- `src/lib/agentExtensionsFixtures.ts`
- `script/agent-extensions-view-check.mjs`
- `docs/SWARMY-S01-DASHBOARD.md`
- La modificación de `app/(app)/agents/office/page.tsx` de PR #8 fue sustituida por la evolución posterior de Office.

No se conservaron fixtures ni estados simulados: el panel actual solo muestra datos reales.

---

## 5. PR #9 — Iván: MCP Fetch/Filesystem

### Descartado como código

No existen en el árbol actual:

- `src/modules/agents/mcpStdioClient.ts`
- `src/modules/agents/s01Extensions.ts`
- `sandbox-s01/`
- `fs_list` / `fs_read`
- El manifiesto `S01_EXTENSIONS_MANIFEST` con Fetch + Filesystem.

### Idea reimplementada

- `src/lib/webFetch.ts` implementa `fetch_url` nativo con validación anti-SSRF (hosts/IPs privadas, redirects, tamaño y timeout). El propio archivo reconoce que está **inspirado en la validación anti-SSRF de Iván (PR #9)**.
- Se expone como capacidad nativa `web-fetch` y se ejecuta en `runExtensionInvocation` sin servidor MCP externo.
- No se incorporó el servidor MCP stdio de Fetch ni el acceso a filesystem, por superficie de riesgo y porque el worker ya tiene un camino nativo controlado.

### Importante

El servidor `mcp/avril-mcp.mjs` **no es** el MCP de Iván. Es el servidor MCP read-only de Avril (6 tools de plano de control) que ya existía en la línea del Dashboard.

El arnés original de marketing de Iván sí se conserva; ver sección 6.

---

## 6. PR #10 — Alejandro: ejecutor compartido y dry-run

### Conservado

- `src/lib/mcpClient.ts` y sus tests, en realidad originados en PR #6/Valeria y conservados exactamente.
- La allowlist de You.com Free (`ALLOWED_MCP_ENDPOINTS` / `ALLOWED_MCP_TOOLS`) sobrevive en `convex/lib/extensionPolicy.ts`, pero reescrita para Convex.

### Reimplementado

- La invocación de extensiones se resolvió con:
  - `convex/extensions.ts` — autorización y cola `extension_invoke`;
  - `script/harness-activity-adapters.mjs` — ejecución real;
  - `src/lib/mcpClient.ts` — transporte;
  - `invoke_extension` / `list_extension_tools` en `src/modules/agents/executeAgentTool.ts`.
- La protección de credenciales se resolvió en la política de extensiones y en la validación de `credentialRef`; no se replica el parche exacto de PR #10 sobre `YOU_API_KEY`.

### Descartado

- `src/lib/sharedMcpExecutor.ts`
- `src/lib/sharedMcpToolExecutor.ts`
- `src/lib/swarmyExtensions.ts`
- `app/api/orchestration/swarmy/extensions/*`
- `script/demo/swarmy-s01-chat-youcom-dryrun.mjs`
- `script/shared-mcp-executor-tests.mjs`
- `script/shared-mcp-tool-executor-tests.mjs`
- El fallback de parsing de tool JSON en texto plano fuera de bloques ` ```tool `.

El dry-run S01 con `isMock` no se conservó: las actividades de extensión actuales son reales y se ejecutan por la cola existente. El `isMock` que queda en el código pertenece a runs/eventos de staging, no al dry-run de PR #10.

---

## 7. Arneses originales que siguen disponibles

El código de los cuatro arneses está vendorizado en `harness/original/` y se ejecuta **sin reimplementar su lógica** mediante `script/harness-original-adapters.mjs`. Está disponible desde el catálogo de actividades y desde Runs/Office.

| Arnés | Autor | Actividad actual | Qué conserva |
|---|---|---|---|
| Prospección | Alejandro Vargas | `github_discovery_original` | 7 búsquedas, gate HTTP, ≥3 repos, log de rechazos, `raw_candidates`, verificados, top 5 e histórico. |
| B2B | Valeria Ramírez | `b2b_intake_original` | Solicitudes → clasificación → faltantes → preguntas → borrador sin enviar → CRM JSON/CSV. |
| Marketing | Iván Contreras | `marketing_campaign` | Briefing → investigación web → copy → fact-check → materiales Markdown + reporte. No publica. |
| Soporte | Kevin Muñoz | `support_ticket_triage` | `SupportTicketRecord` → clasificación, redacción de secretos/PII, escalamiento, dev handoff y borrador FAQ. |

Repositorios y commits originales están en `harness/original/README.md` y en cada `SOURCE.md`. El único cambio de código documentado es un timeout de red en el cliente del arnés de marketing para no bloquear al worker; su lógica y fallback de modelos siguen intactos.

Los arneses son prototipos acotados: si falta una dependencia o llave, la actividad queda `blocked` con un mensaje accionable; no se simula el resultado.

---

## 8. Inventario de decisiones

### Conservado exactamente

- Valeria: `mcpClient.ts`, `mcp-client-check.mjs`, `mcp-client-tests.mjs`.
- Kevin: `swarmyRuns.ts`, `handoffChain.ts`, `swarmy-runs-check.mjs`, `app/(app)/agents/swarmy/page.tsx`, `SwarmyPanels.tsx`.
- Los cuatro arneses originales en `harness/original/` y sus adaptadores.

### Reimplementado sobre la arquitectura actual

- Registro/asignación/allowlist de extensiones (PR #7).
- Invocación MCP mediante cola + worker (PR #7/#10).
- `fetch_url` nativo con anti-SSRF inspirado en Iván (PR #9).
- Panel de extensiones dentro de Team, reducido desde PR #8.

### Parcial

- PR #6: cliente conservado; ejecutores compartidos sustituidos.
- PR #8: Runs/handoff conservados; `AgentNodeDetail` y campos avanzados no.
- PR #10: cliente conservado; ejecutor/dry-run/parsing no.

### Descartado deliberadamente

- Rutas `/swarmy/extensions`, `swarmyExtensions.ts` y seeding W46.
- `sharedMcpExecutor` / `sharedMcpToolExecutor`.
- `AgentNodeDetail`, fixtures y vista simulada de extensiones.
- MCP stdio Fetch/Filesystem y `fs_list`/`fs_read`.
- Dry-run S01 con `isMock` y parsing de JSON fuera de bloques.
- Tests específicos de esos componentes; la cobertura actual vive en `extensions-*`, `mcp-client-*`, `agent-extensions-ui-check` y `swarmy-runs-check`.

---

## 9. Nota

Este documento no modifica el comportamiento del producto. Su objetivo es reconocer el trabajo original y dejar claro qué se conservó, qué se reimplementó y qué se descartó, para que la autoría y las decisiones técnicas sean auditables.

---

## 10. Consolidación fase 1 — documentación y observabilidad (2026-12-13)

**Base:** `main` @ `92cc051`. **Sin merges de ramas antiguas.** Se recuperó únicamente
documentación y evidencia, más una corrección de observabilidad del worker.

### 10.1 Qué se recuperó, por autor

| Autor | Aporte recuperado | Dónde quedó |
|---|---|---|
| **Kevin** | Contrato detallado de las dos actividades, límites y la revalidación E2E del 2026-12-11 (`kevin-e2e-main` @ `a01a725`) | `docs/SOPORTE_HARNESS_VALIDATION.md` (secciones 2, 6 y 7). No se creó un segundo documento. |
| **Alejandro** | Contrato de las tres actividades de prospección, flujo worker/Hermes y matriz de pruebas (`f33967a`) | `harness/original/prospecting/DASHBOARD.md` + `docs/PROSPECTING_AND_HERMES_INTEGRATION.md`. El `README.md` original del prototipo **se preserva intacto**. |
| **Valeria** | Matriz B2B, contrato de siete puntos, límites de Action Gateway y diseño de Trello (`6478a03`) | `docs/B2B_ACTION_GATEWAY_CLOSEOUT.md` + `docs/TRELLO_ACTION_GATEWAY_READ_ONLY.md`. Rutas de Extensions corregidas y evidencia marcada como histórica. |
| **Iván** | Contrato de integración de Marketing, fixture reproducible, reporte de QA y servidor MCP de Venice (`560f2bd`) | `harness/original/marketing/README.md`, `harness/original/marketing/briefing_swarmy_s01.json`, `docs/QA-MARKETING-VENICE-S01.md`, `docs/Specs/AVRIL-SWARMY-S01.md`, `mcp/venice/` y `script/venice-mcp-check.mjs` (integrados el 2026-12-13 como herramienta standalone, sin cablear al worker). |

### 10.2 Correcciones aplicadas

- **Contador de estados del worker.** `finish()` incrementaba `completed` para cualquier
  estado, así que una actividad `blocked` se reportaba como `completed`. Ahora cada
  desenlace suma en su contador (`completed`, `failed`, `blocked`; un estado desconocido
  suma en `errors`). Lógica pura en `script/harness-worker-stats.mjs`, usada por
  `script/harness-worker.mjs`.
- **Rutas obsoletas de Valeria.** `/api/orchestration/swarmy/extensions[/invoke]` se
  reemplazaron por el modelo real de `main`: `GET/POST /api/orchestration/extensions`,
  `/discover`, `/toggle`, `/runs` y la invocación por `invoke_extension` →
  `extension_invoke` en la cola.
- **Afirmaciones no reproducibles.** Se retiraron las que dependían de código no versionado
  (`trelloReadTools.ts`, `trello-live-check.mjs`) o de rutas inexistentes. Trello quedó como
  diseño explícito, no como capacidad.
- **Evidencia histórica vs vigente.** Las pruebas de diciembre se etiquetaron como
  reportadas en su fecha y entorno; no se presentan como revalidadas el 2026-12-13.
- **READMEs originales.** El README de prospección se preserva intacto y el contrato vive en
  `DASHBOARD.md`. El de marketing lo actualiza su propio autor (Iván): conserva la estructura
  y el contenido original y añade el contrato de integración, además de ajustar la
  instalación al repo.

### 10.3 Pruebas añadidas

- `script/worker-status-counter-check.mjs` (`npm run worker:stats:check`): 8 casos, incluida
  la regresión `blocked` ≠ `completed` y la secuencia del E2E de Kevin.
- `script/marketing-fixture-check.mjs` (`npm run marketing:fixture:check`): 8 casos que
  validan la fixture contra `normalizeActivityInput` real de `main`.

### 10.4 No recuperado en esta fase

- Código del stack S01 (`swarmyExtensions.ts`, `sharedMcpExecutor`, `sharedMcpToolExecutor`,
  `AgentNodeDetail`, rutas `/swarmy/extensions`, `src/lib/mcpClient.ts` de la rama).
- `src/lib/mcpClient.ts` y `script/mcp-client-tests.mjs` de `feat/s01-mcp`: `main` conserva
  la versión endurecida.
- `docs/Specs/AVRIL-SWARMY-S01.md`: se recuperó el 2026-12-13 como **histórico reconciliado**,
  con una sección de estado en `main`; el plan original no se ejecutó al pie de la letra.
- **DigitalOcean OAuth** (PR #14): no se hizo merge del PR, pero su infraestructura OAuth se reconstruyó en `main` y se reutilizó para Google. El flujo **per-client DO** quedó archivado; la ruta vigente es el gateway gestionado.
- **Venice MCP** (PR #12): integrado el **2026-12-13** como herramienta **standalone**
  (`mcp/venice/`, `script/venice-mcp-check.mjs`), con mock por defecto y `live` explícito.
  No se cableó al worker ni al modelo de extensiones.

### 10.5 Pendientes para la siguiente sesión

1. ~~Decisión propietario↔organización y tokens para DigitalOcean OAuth~~: resuelto;
   el flujo per-client quedó archivado y la ruta vigente es el gateway gestionado.
2. Decisión de arquitectura para **cablear** Venice MCP al worker (capacidad nativa vs
   MCP HTTP/stdio), clasificación `write` y aprobación humana. El MCP ya está en `main`
   como standalone; sin clave o modo `live` debe quedar `blocked`, no simulado.
3. Conector Enterprise de staging para validar conectar/desconectar agentes.
4. Revalidar en staging las rutas de Extensions con el modelo actual.

---

## 11. Fase 2 — OAuth por organización (antecedente) y gateway gestionado (2026-12-13)

**Autoría del antecedente:** Valeria Ramírez — PR #14 (`feat/digitalocean-oauth`), commits
`8aaecc9`, `ca9ba9b`, `4ca89e9`, y su documento `docs/DIGITALOCEAN_OAUTH_REVIEW.md`.
**Estado:** consolidado en `main` y desplegado en producción (`83168a0`). El flujo
**OAuth de DigitalOcean por cliente quedó archivado**; no es la ruta de producto.
La infraestructura OAuth reconstruida se conserva para Google Workspace directo,
que permanece deshabilitado en producción.

No se hizo merge del PR #14. Se recuperó la capacidad funcional sobre la arquitectura de
`main`, resolviendo las decisiones que el PR dejaba abiertas. Para el gateway DOAG la
autenticación es token de servicio + actor de organización, no OAuth por cliente.

### 11.1 Decisiones

- La conexión OAuth pertenece a la **organización** y la autoriza un usuario con rol `admin`;
  `ownerAddress` queda solo como auditoría. Esto sustituye el modelo "token del propietario"
  del PR #14.
- Los tokens se guardan **cifrados en Convex** (AES-256-GCM) y la clave
  (`OAUTH_TOKEN_ENCRYPTION_KEY`) vive únicamente en Next y en el worker. Convex nunca descifra.
- Se reutilizan Extensions, el cliente MCP, el worker y Runs. La integración es una fila de
  `extensions` con `authMode: 'oauth'` y `authProvider`.
- Solo lectura de extremo a extremo: descubrimiento filtra `readOnlyHint`, excluye
  `action_invoke`/`action_code` y la política deniega `write`.
- `resolveExtensionInvocationServer` **no cambia de firma** (el PR #14 la rompía). El worker lee
  la conexión con el secreto de servidor.

### 11.2 Conservado, reconstruido y descartado

| Categoría | Elemento |
|---|---|
| Conservado (patrón) | PKCE S256, state cifrado en cookie + hash de un solo uso, lease de refresh, respuestas `no-store`, validación de actor en callback. |
| Reconstruido | `convex/oauth.ts`, `convex/lib/oauthProviders.ts`, `src/lib/oauth/*`, rutas `/api/oauth/[provider]/*`, panel de UI, integración del worker. |
| Descartado | Tokens por wallet sin organización, allowlist de endpoint/tool en la política genérica, endpoint con UUID incrustado, cambio de firma del resolver, UI con caracteres corruptos. |
| Diferido | Runbook del Preview y evidencia de staging del flujo per-client (archivado). Ver `docs/DIGITALOCEAN_OAUTH_ACTION_GATEWAY.md` (histórico). |

### 11.3 Pruebas

`npm run oauth:check` → **63/63** (simuladas: Convex en memoria, MCP inyectado, `fetch`
simulado). Cubre cifrado, autenticación de rutas, permisos, aislamiento entre organizaciones,
descubrimiento read-only, refresh con lease y invocación. Sin ejecuciones reales contra
DigitalOcean.

## 12. Archivo y limpieza de ramas (2026-12-21)

Tras confirmar que el trabajo útil de las entregas S01 ya estaba consolidado en `main`
(secciones anteriores), se cerraron los PRs #6–#10, #12, #13 y #14 como superseded y se
eliminaron sus ramas, junto con las ramas mergeadas y las personales antiguas.

Para no perder la documentación histórica ni la historia de código:

- Los documentos de ramas no presentes en `main` se conservan en
  [`docs/archive/s01/`](archive/s01/README.md), con su rama de origen.
- Cada rama no mergeada conserva su punta en un tag bajo
  `archive/s01/2026-12-21/*`; las ramas ya mergeadas siguen alcanzables desde `main`.
- Tras la integración final, la única rama activa es `main`; `feat/avril-harness` se integró y eliminó.

