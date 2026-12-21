# Avril Harness 2.0 — Runbook de producción

**Fecha de despliegue:** 2026-12-21.
**Commit de código:** `90c48fc` (más este runbook en el commit de documentación).
**App:** https://app.avril.life
**Convex producción:** deployment `outstanding-swordfish-684`.

## Qué se desplegó

- Funciones y esquema de Convex, incluido `harnessTurns` (idempotencia atómica).
- Código del Dashboard con `/api/harness/turn` y el puente `HARNESS_KERNEL` del chat de agentes.
- `HARNESS_KERNEL=1` en Vercel producción: los chats de agentes (`sessionId` + `agentKey`) usan el kernel nuevo; el chat general del Dashboard conserva su camino anterior.
- Inferencia del harness en producción con NVIDIA NIM:
  - `AVRIL_MODEL_BASE_URL=https://integrate.api.nvidia.com/v1`
  - `AVRIL_MODEL=thinkingmachines/inkling-2-mini`
  - `NVIDIA_API_KEY` como secret de Vercel (el valor no está en el repo).

## Orden de despliegue

1. `npm run typecheck`, `npm run harness:test`, `npm run p0:verify`, `npm run build`.
2. `npx convex deploy --yes` (las tablas/funciones del harness son aditivas).
3. Configurar las variables de entorno de Vercel producción.
4. Desplegar `main` en Vercel (auto-deploy del repo o `npx vercel --prod`).
5. Verificar `/api/health`, el CLI conectado y el chat de agentes del Dashboard.

## Verificación funcional

- CLI conectado contra la app de producción, usando una sesión y organización reales del deployment de producción; `get_company_blueprint` respondió con el nombre de la empresa.
- `POST /api/chat/respond` con sesión firmada, `sessionId` + `agentKey`: respuesta `kernel: true`, `reply` real y `result` del kernel.
- Sesión de prueba creada en producción: **Harness Production Smoke** (organización **Avril.Life**, agente `swarm-strategy`).
- `inferenceUsage` de producción registra `provider: nvidia`, `model: thinkingmachines/inkling-2-mini`, `ok: true`.
- `orchestrationEvents` de la sesión de prueba contiene `harness.telemetry`, `harness.audit` y `harness.provenance`.

## Rollback

- **App:** promover el deployment anterior en Vercel o revertir el commit y redesplegar. `HARNESS_KERNEL=0` (o quitar la variable) y redesplegar desactiva el kernel nuevo manteniendo el chat anterior.
- **Convex:** `harnessTurns` es aditiva; puede quedarse sin afectar al runtime anterior. Si hace falta revertir funciones, revertir el commit correspondiente y ejecutar `npx convex deploy --yes`.
- **Inferencia:** quitar `AVRIL_MODEL_*`/`NVIDIA_API_KEY` de producción haría que el harness vuelva a la resolución "Auto" del Dashboard. No se recomienda sin decidir antes el proveedor.

## Límites conocidos y pendientes

- CLI: el token sigue siendo `DASHBOARD_APP_TOKEN` + wallet/membresía; falta tokens por usuario/agente.
- CLI: aprobar/rechazar propuestas se hace desde el chat de agentes del Dashboard; falta comando de aprobación en CLI.
- CLI: Ctrl+C cancela la petición local; el turno del servidor puede continuar. Falta cancelación remota real.
- MCP: la integración y el ToolPort funcionan, pero no hay un conector MCP operativo configurado en producción.
- Metacognición: el runner consulta lecciones por sesión/agente; no había lecciones activas en la sesión de prueba.
- Rate limit del endpoint: es best-effort por instancia; falta límite distribuido.
- Retención: los eventos del harness se guardan en `orchestrationEvents`; falta política de retención/archivado.
