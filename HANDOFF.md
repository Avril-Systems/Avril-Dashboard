# HANDOFF — Agent Connect (Enterprise) · MCP · Router

**Fecha:** 2026-11-30 · **Entorno:** dev (`academic-chinchilla-476`, tenant `AVRIL_STAGING_TENANT`) · **Plano:** Enterprise (`vps-avril0t`)
**Ramas:** `feat/agent-connect-enterprise` (Avril-Dashboard) · `feat/enterprise-seat-connector` (LaunchHermes, commit `f453263`)
**Regla de esta entrega:** nada de Lab, nada de launchers comerciales, nada de auto-buy, nada de producción.

---

## 1. Resumen ejecutivo

Se implementó el flujo **Add Agent** para conectar un agente externo (seat Hermes de Enterprise) a una sesión del Dashboard, con rol de orquestador o worker, conexión/desconexión y cambio de orquestador. La identidad, el token MCP, el mapeo del router y la configuración del seat los aplica un **conector aditivo en el launcher Enterprise**.

**Estado:** el flujo está implementado y parcialmente validado, con **un bloqueo conocido**: el gateway de Hermes descubre MCP de forma perezosa y su primer agente tras un reinicio puede quedarse sin las tools `mcp__avril__*`. La configuración del seat es correcta (idéntica a la que funcionaba manualmente) y `hermes mcp test avril` descubre 6 tools; el problema es de **readiness del gateway**, no de configuración. No se siguió iterando por indicación del usuario.

---

## 2. Qué funciona / qué no

| Pieza | Estado | Evidencia |
|---|---|---|
| Modo nativo OOTB | **OK** | `Avril · Swarmy` sin `orchestratorAgentKey`; `swarm-strategy` vuelve a ser orquestador |
| MCP de solo lectura | **OK** | `avril-mcp` activo; 6 tools; F1 validado (empresa, agentes, intenciones, resultados, aislamiento) |
| Config MCP del seat | **OK** | `config.yaml` + `.env` idénticos a la configuración manual; `hermes mcp test avril` → 6 tools |
| Agent Router | **OK** | `POST /run`; conversación externa con MCP real en al menos dos turnos (6 agentes + intención) |
| Add Agent (UI/API) | **OK (UI compila)** | Modal + rutas `agents/available|connect|disconnect|orchestrator`; `/agents/office` 200 |
| Cambio de orquestador | **OK** | `orchestratorAgentKey` nulo ↔ `ent:hermes_test_01` |
| Mover agente + revocación | **OK (datos)** | Avril: `blocked`/`connected:false`; QA: `idle`/`connected:true`; token y router reasignados |
| Conectar automático con MCP listo | **INESTABLE** | Puede devolver `CONNECT_FAILED` o quedar `connected` sin tools en el gateway |
| Desconectar | **No validado end-to-end** tras el último estado | Ruta implementada; no se ejecutó el ciclo final |
| Delegación (F2/F3) | **No implementada** | — |
| `mcp.app.avril.life` | **Pendiente DNS** | Se usa `mcp.enterprise.avril.life` |

**Estado operativo actual:**
- `Avril · Swarmy` (`m97277rgqhezjj37a16w7rr6gd8k1m0c`): orquestador **nativo**; agente `ent:hermes_test_01` **blocked/desconectado**.
- `Harneses QA` (`m97fcrrfy4kahm7ydef8ez6cw58k07y1`): agente `ent:hermes_test_01` ligado (`connected:true`, epoch `1796063548114`) **pero gateway con tools inconsistentes**. No usar hasta aplicar la solución mínima.
- Seat `hermes_test_01` (`hermes:enterprise:hermes_test_01`): config MCP presente; MCP/Router sanos.
- Servicios Enterprise: `avril-mcp` (127.0.0.1:4020) y `agent-router` (127.0.0.1:4010) activos; Caddy `mcp.enterprise.avril.life`.

---

## 3. Arquitectura

```
Agent Office ── Add Agent ──► /api/orchestration/agents/* (Dashboard, server-side)
                                 │
                 ┌───────────────┼────────────────────┐
                 ▼               ▼                    ▼
        Enterprise connector  Agent Router        Convex (dev)
        (launcher aditivo)    /run (Hermes)       sesión, agentes,
                 │               │                 intenciones, traza
                 ▼               ▼
        seat Hermes ◄──── MCP (agents → Dashboard)
```

- **Modalidad A:** orquestador nativo + 4 arneses nativos (sin cambios).
- **Modalidad B:** agente externo con `meta.external.seatRef`; puede ser orquestador o worker.
- **Identidad:** `ent:<companyId>`; token MCP ligado a `(sessionId, agentKey)`; router `seatRef = hermes:<plane>:<companyId>`.
- **Orquestador:** campo `orchestrationSessions.orchestratorAgentKey`; si existe, ese agente manda y el nativo queda genérico.
- **Runtime session:** `avril:<sessionId>:<agentKey>:<runtimeEpoch>` (epoch nuevo por conexión para evitar sesiones viejas sin tools).
- **Prompt externo:** separado del nativo (`buildExternalAgentSystemPrompt`), porque el nativo dice “no ejecutás acciones” y no debe aplicar a un agente con MCP.

---

## 4. Cambios por repo

### Avril-Dashboard (rama `feat/agent-connect-enterprise`)

| Archivo | Cambio |
|---|---|
| `convex/schema.ts` | `orchestrationSessions.orchestratorAgentKey` opcional |
| `convex/serverOrchestration.ts` | mutación `setSessionOrchestratorServer` |
| `src/lib/convexServer.ts` | wrapper `setSessionOrchestrator` |
| `src/lib/enterpriseConnector.ts` | cliente del conector (list/connect/disconnect) |
| `src/lib/agentRouter.ts` | cliente del router |
| `app/api/orchestration/agents/available/route.ts` | listar seats/agentes (operador) |
| `app/api/orchestration/agents/connect/route.ts` | conectar/mover; upsert agente + orquestador |
| `app/api/orchestration/agents/disconnect/route.ts` | desconectar; revocar MCP/router |
| `app/api/orchestration/agents/orchestrator/route.ts` | cambiar/limpiar orquestador |
| `app/api/chat/respond/route.ts` | rama externa, epoch, prompt externo, agente desconectado |
| `src/modules/agents/agentPersonas.ts` | precedencia del orquestador + `resolveExternalSeatRef` |
| `src/modules/agents/buildAgentSystemPrompt.ts` | `buildExternalAgentSystemPrompt` |
| `src/components/office/AddAgentDialog.tsx` | modal Add Agent |
| `app/(app)/agents/office/page.tsx` | botón, badge de orquestador, integración |
| `router/` | Agent Router + systemd + README + deploy |
| `mcp/` | MCP read-only + systemd + README + deploy |
| `script/attach-external-seat.mjs` | ligar/desligar seat manualmente (dev) |
| `script/seed-session-context.mjs` | sembrar intención + actividad + traza (dev) |

### LaunchHermes (rama `feat/enterprise-seat-connector`)

| Archivo | Cambio |
|---|---|
| `src/seat-connector.ts` | conector Enterprise (list/connect/disconnect, MCP + router + restart) |
| `src/server.ts` | rutas `/api/enterprise/*` antes de `requireLauncherAuth` |
| `docs/ENTERPRISE_SEAT_CONNECTOR.md` | contrato, env, despliegue, límites, divergencia del host |

### vps-avril0t (desplegado, no versionado)

| Ruta | Contenido |
|---|---|
| `/home/gerry/LaunchHermes/src/seat-connector.ts` | conector |
| `/home/gerry/LaunchHermes/src/server.ts` | parche con rutas del conector (versión del host) |
| `/home/gerry/LaunchHermes/.env` | `CONNECTOR_ENABLED`, `CONNECTOR_TOKEN`, `CONNECTOR_PLANE`, `MCP_PUBLIC_URL`, `MCP_TOKENS_FILE`, `ROUTER_SEATS_FILE` |
| `/home/gerry/agent-router/{agent-router.mjs,router.env,seats.json}` | router + mapeo de seats (0600) |
| `/home/gerry/avril-mcp/{avril-mcp.mjs,mcp.env,tokens.json}` | MCP + tokens hasheados (0600) |
| `/etc/systemd/system/{agent-router,avril-mcp}.service` | servicios habilitados |
| `/home/gerry/apps/reverse-proxy/Caddyfile` | sitio `mcp.enterprise.avril.life` (backup `Caddyfile.bak-mcp-*`) |

PM2: `launchhermes` (Enterprise) reiniciado; `avril-harness-worker` activo (tenant dev). **No se tocó `launchhermes` de avril01.**

---

## 5. Reconciliación local / GitHub / host

- **Dashboard:** rama `feat/agent-connect-enterprise` empujada a `origin` (PR pendiente de crear). No se mergeó a `main` ni se desplegó a Vercel.
- **LaunchHermes:** rama `feat/enterprise-seat-connector` empujada (commit `f453263`; PR pendiente). No se mergeó a `main`.
- **Host avril0t:** ejecuta el conector compilado (`dist/`) con el parche equivalente en su `src/server.ts`. **La versión de `src/server.ts` del host difiere de la rama local** (imports de capacidad/flota distintos); no copiar la rama sobre el host sin diff. El conector en sí es el mismo archivo.
- **avril01 (comercial):** sin `seat-connector.ts`, sin env `CONNECTOR_*`, `dist/server.js` sin referencias a `enterprise/seats`, proceso del launcher anterior a este trabajo. **Lab no fue modificado.**
- **Convex:** schema/funciones empujados **solo a dev** (`academic-chinchilla-476`). Producción intacta.
- **Secretos:** tokens solo en `.env` del host (0600), `tokens.json` con hash (0600) y `router.env` (0600); no están en el repo ni en Convex.

---

## 6. Errores conocidos y cambios incompletos

1. **Readiness MCP del gateway (bloqueante).**
   - Confirmado: la config del seat es idéntica a la manual y `hermes mcp test` ve 6 tools, pero el **agente del gateway** puede tener una lista de tools sin `mcp__avril__*`.
   - El gateway descubre MCP de forma perezosa al crear el primer agente; `hermes mcp test` (CLI), `/health` y `lastAuthAt` **no** prueban que el agente tenga tools.
   - La secuencia manual que funcionaba: config + reinicio + **primer chat** (dispara discovery) + segundo chat (ya con tools).
   - No confirmado: por qué el discovery a veces tarda ~2 min. Sospechoso principal: el cambio de `GET /mcp` de **405** (época manual) a **200 SSE**, que altera el cliente streamable HTTP de Hermes.
2. **Connect puede fallar o mentir.** El conector puede devolver `CONNECT_FAILED` tras la espera, o el agente quedar `connected:true` sin tools (caso actual de `Harneses QA`).
3. **Warm-ups/timeouts añadidos** (`lastAuthAt`, `lastToolsListAt`, 240 s): deben retirarse; el usuario pidió no seguir por esa vía.
4. **`mcp.app.avril.life` no resuelve.** Falta registro DNS A → `13.140.138.74` en la zona de `app.avril.life` (Vercel DNS). Hoy se usa `mcp.enterprise.avril.life`.
5. **Un seat = un agente/sesión.** Mover revoca el anterior; no hay multi-sesión. El `runtimeEpoch` reinicia la conversación del runtime en cada conexión.
6. **Seat remoto no soportado.** El conector solo opera seats locales (`avril02-local`/`master-local`); usa `docker exec`, no SSH.
7. **Desconectar sin validación final.** Ruta implementada y revisada, pero no se ejecutó el ciclo completo tras el último estado.
8. **Registro Enterprise = launcher, no la app Enterprise.** Se listan los seats `ready` del launcher Hermes; los “empleados” de `Avril-Enterprise` (`data/enterprise-agents.json`) no se consultan todavía.
9. **Lab y BYO son placeholders** en la UI (tabs deshabilitadas).
10. **Sin tests nuevos** para conector/rutas; solo `typecheck` y `agents:check`.

---

## 7. Próximos pasos (orden recomendado)

1. **Revertir `GET /mcp` a 405** (como en la época manual) y retirar el stream SSE. Probar la secuencia manual exacta con el seat.
2. **Quitar warm-ups/heurísticas** del conector: solo config + reinicio + `/health`. No declarar MCP listo desde el conector.
3. **Connect en dos fases:** aplicar/registrar (estado `initializing`) → **un turno de verificación explícito** (“responde OK”) → solo entonces `connected` y epoch del usuario. Es la secuencia manual codificada, sin heurísticas.
4. **Corregir el estado inconsistente** de `Harneses QA` (marcar desconectado/verificar antes de conectar).
5. **Validar desconectar** y el retorno a orquestador nativo.
6. **DNS `mcp.app.avril.life`** y cambio de URL en Caddy/seat.
7. **MCP en provisioning** (antes del primer arranque del gateway) para que el primer agente nazca con tools; y soporte de seats remotos.
8. **F2/F3:** delegación con cola/worker, intenciones por `agentKey`, herramientas de escritura con confirmación.
9. **Lab/BYO** y registro de empleados de Enterprise; tests del conector/rutas.

---

## 8. Cómo reanudar

**Hosts y servicios**
```sh
ssh vps-avril0t
systemctl status avril-mcp agent-router
/home/gerry/.npm-global/bin/pm2 ls | grep launchhermes
curl -s http://127.0.0.1:4020/health    # MCP
curl -s http://127.0.0.1:4010/health    # Router
```

**Túneles desde el Mac (dev)**
```sh
ssh -N -L 4010:127.0.0.1:4010 vps-avril0t   # router
ssh -N -L 3101:127.0.0.1:3100 vps-avril0t   # conector (launcher Hermes)
```

**Dashboard (dev)**
```sh
npm run dev
npx convex dev --once --typecheck disable   # solo si cambia schema/funciones
npm run typecheck && npm run agents:check
```

**Variables (nombres, nunca valores en repo):** `CONVEX_URL`, `CONVEX_SERVER_SECRET`, `SWARMY_TENANT_ID`, `SWARMY_WORKSPACE_ID`, `AGENT_ROUTER_URL`, `AGENT_ROUTER_TOKEN`, `ENTERPRISE_CONNECTOR_URL`, `ENTERPRISE_CONNECTOR_TOKEN`, `ROUTER_TOKEN`, `SEATS_FILE`, `MCP_TOKENS_FILE`, `CONNECTOR_ENABLED`, `CONNECTOR_TOKEN`, `CONNECTOR_PLANE`, `MCP_PUBLIC_URL`, `ROUTER_SEATS_FILE`, `MCP_HEALTH_URL`.

**IDs de referencia:** sesión `Avril · Swarmy` = `m97277rgqhezjj37a16w7rr6gd8k1m0c`; `Harneses QA` = `m97fcrrfy4kahm7ydef8ez6cw58k07y1`; seat = `hermes_test_01`; `seatRef` = `hermes:enterprise:hermes_test_01`; `agentKey` = `ent:hermes_test_01`.

**Validación rápida**
```sh
# listar seats Enterprise (vía túnel 3101)
curl -s http://127.0.0.1:3101/api/enterprise/seats -H "Authorization: Bearer $ENTERPRISE_CONNECTOR_TOKEN"

# estado de la sesión
curl -s "http://127.0.0.1:3000/api/orchestration/session?sessionId=<id>" -H "x-dashboard-token: $NEXT_PUBLIC_DASHBOARD_APP_TOKEN"
```

---

## 9. Verificación de no impacto

- **Lab (`vps-avril01`):** sin conector, sin env `CONNECTOR_*`, `dist/server.js` sin `enterprise/seats`, proceso del launcher previo a este trabajo.
- **`Lab-Avril-Life` repo:** sin cambios nuestros.
- **Producción:** sin deploy a Vercel ni a Convex producción; sin merge a `main`.
- **Auto-buy / flota:** sin cambios; `CONTABO_AUTO_BUY=false` y `AUTO_PROVISION_THRESHOLD=0` en Enterprise.

---

## 10. Evidencia clave

- F1 MCP: `hermes mcp test avril` → 6 tools; `get_session_context` devolvió empresa, 6 agentes, intención y actividad completada; actividad de otra sesión rechazada.
- Conversación externa con MCP real: respuesta con los 6 agentes y la intención estratégica.
- Cambio de orquestador: `null` ↔ `ent:hermes_test_01` verificado en la sesión.
- Mover: Avril `blocked/connected:false`; QA `idle/connected:true`; binding del conector en QA.
- Logs del gateway: `MCP: registered 6 tool(s)` a las 12:33:40, con `GET /mcp 200`; el agente de la sesión seguía sin tools → confirma el desfase gateway/CLI.
- `typecheck` limpio; `agents:check` 45/45.

---

## 11. Seguridad

- Tokens MCP: solo hash en `tokens.json` (0600); el token crudo vive en el `.env` del seat (0600).
- Router: `seats.json` (0600) con la API key del seat; el router y MCP escuchan solo en loopback.
- MCP público únicamente por Caddy con TLS y Bearer.
- Conector: token propio (`CONNECTOR_TOKEN`), rutas antes de `requireLauncherAuth`; el token del launcher no se comparte con el Dashboard.
- No commitear `.env.local` ni los ficheros de `/home/gerry/{avril-mcp,agent-router}`.

---

**Nota:** este documento refleja el estado al cierre. El bloqueo de readiness MCP es el primer punto a resolver; no se siguió iterando por indicación del usuario.
