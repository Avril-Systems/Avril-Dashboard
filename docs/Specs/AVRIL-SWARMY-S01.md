# Swarmy S01 — Extensions & Integrations

> **Documento de planificación (histórico).** Se conserva el plan acordado al inicio de S01.
> La integración real se hizo por recuperación selectiva sobre `main`, no por merge de las
> ramas de entrega; el estado vigente está en **§ Estado en `main` (reconciliación
> 2026-12-13)** al final. Donde el plan y `main` difieren, manda `main`.

## Objetivo
Ampliar el Agent Office existente para que cada agente pueda utilizar herramientas externas reales. Reutilizar el trabajo W46 de Iván y Valeria y los adaptadores, runs y persistencia de S00. No sustituir el runtime ni iniciar otro dashboard.

## Entrega inicial — miércoles 2 de diciembre de 2026
Desde un nodo del Agent Office, seleccionar una extensión, habilitarla para el agente, invocarla mediante el chat, consultar el resultado real en Runs y deshabilitarla. Mostrar el origen del arnés y enlace al código cuando esté disponible.

## Contrato mínimo propuesto
- Registro de extensión: id, nombre, tipo (MCP/API/tool/skill), configuración no secreta, herramientas disponibles y permisos.
- Asignación por tenant/workspace/agente: extensionId, enabled, referencia de credencial opcional.
- Ejecución: tool id, argumentos validados, contexto autorizado del agente y runId; resultado o error real asociado al run. Reutilizar la cola/worker y contratos de S00 donde corresponda.
- MCP: descubrimiento tools/list e invocación tools/call mediante cliente común. API directa cuando resulte más sencilla. Skills aportan instrucciones, no permisos adicionales.
- Secretos solo del lado servidor, alcance mínimo, lectura por defecto y aprobación humana para escrituras externas. No guardar secretos en Git, chat, logs o configuración pública. No instalar código arbitrario desde el navegador.

## Distribución
- Kevin (feat/s01-dashboard): detalle de nodo, Extensions y Runs. → integrado por recuperación selectiva; ver `docs/KEVIN_S01_RECOVERY.md` y `docs/TEAM_CONTRIBUTIONS.md`.
- Alejandro (feat/s01-backend): registro, asignación, puente de ejecución y resultado observable; acordar contrato con el equipo el lunes. → reimplementado sobre el modelo actual de `main`.
- Iván (feat/s01-tools): reutilizar Fetch y Filesystem (sandbox acotado); GitHub de solo lectura como siguiente integración. → **PR #9 no integrado**; solo sobrevive `fetch_url` nativo de `main`.
- Valeria (feat/s01-mcp): reutilizar You.com Free; Google Calendar de solo lectura como siguiente integración autenticada. → cliente MCP conservado; ejecutores reimplementados.
- Joanna: revisar aislamiento y credenciales con base en W46; concluir documentación pendiente de auto-buy con apoyo del operador, sin sudo ni cambios productivos.

Para el miércoles, priorizar una integración real de Iván y una de Valeria en el flujo común; GitHub/Calendar pueden quedar como siguiente paso si la autorización externa bloquea. No repetir catálogos ni baterías de QA completas.

## Roadmap comercial
GitHub, Trello, Google (Drive/Gmail/Calendar), X, LinkedIn, Meta (WhatsApp/Instagram/Facebook), Venice AI. No se exige implementar todo en S01. Las capacidades de publicación y envío requieren autorización explícita.

## Trabajo y aceptación
Ramas individuales desde feat/swarmy-s01; PRs hacia esa rama, README breve y demo funcional. Avances lunes 30 de noviembre. Desarrollo aislado, sin credenciales productivas ni cambios en launchers, producción o main. Integración a main únicamente tras revisión y aprobación del responsable. Mantener compatibilidad con S00. Los hallazgos W46 son históricos y deben verificarse antes de asumir que siguen vigentes.

## Estado en `main` (reconciliación 2026-12-13)

La integración de S01 se ejecutó en fases de **recuperación selectiva** sobre `main`
(commits de consolidación del 2026-12-10 al 2026-12-13). No se mergearon las ramas
`feat/s01-*` ni se reintrodujo el stack S01 antiguo (`swarmyExtensions`, `sharedMcp*`,
`AgentNodeDetail`, rutas `/swarmy/extensions`).

| Área | Estado en `main` | Evidencia |
|---|---|---|
| Identidad de agentes y conversaciones | Integrado (reimplementado) | `docs/S01_AGENT_IDENTITY_CHATS.md` |
| Observabilidad de runs y contadores del worker | Integrado (recuperación selectiva) | `docs/KEVIN_S01_RECOVERY.md`, `docs/TEAM_CONTRIBUTIONS.md` |
| Extensions y ejecución MCP/tools | Integrado sobre el modelo actual (registro, toggle, runs, worker) | `convex/extensions.ts`, `docs/TEAM_CONTRIBUTIONS.md` |
| Marketing (`marketing_campaign`, `site_audit`) | Integrado y vendorizado | `harness/original/marketing/`, `docs/QA-MARKETING-VENICE-S01.md` |
| Venice AI (medios) | **Standalone**, no cableado al worker | `mcp/venice/`, `script/venice-mcp-check.mjs`, `docs/QA-MARKETING-VENICE-S01.md` |
| Fetch/Filesystem MCP (PR #9) | **No integrado**; solo `fetch_url` nativo | `docs/TEAM_CONTRIBUTIONS.md` |

Notas de alcance:

- **Venice AI** se integra como servidor MCP `stdio` invocable a demanda, con **mock por
  defecto y live explícito** (`VENICE_MCP_MODE=live`). `venice_generate_image` y
  `venice_queue_video` consumen crédito y son escrituras externas: no se conectan al worker
  ni al modelo de extensiones sin adaptador, clasificación `write` y aprobación humana.
- La inferencia de texto con Venice (`convex/lib/venice.ts`, `VENICE_INFERENCE_KEY`) es una
  capacidad distinta y preexistente; no usa `mcp/venice`.
- `docs/Specs/AVRIL-SWARMY-S00.md` sigue siendo la fuente de verdad de la arquitectura;
  este documento solo registra el plan y el cierre de S01.
