# Acciones estructuradas en el chat

**Estado:** `connect_integration` implementado sobre la Generative UI existente.
OfficeAgentChat y `/chats` comparten el mismo renderer. No hay sistema paralelo.
En producción (`app.avril.life`, `83168a0`) la única ruta habilitada es DigitalOcean
Action Gateway; Google Workspace directo sigue deshabilitado sin `GOOGLE_OAUTH_*`.

## 1. Reutilización

| Pieza existente | Uso |
|---|---|
| `src/modules/generativeUi/schema.ts` | Catálogo cerrado; nuevo bloque `action` |
| `src/modules/generativeUi/protocol.ts` | Fence ` ```ui ` y validación |
| `src/modules/generativeUi/turn.ts` | Composición del documento del turno |
| `components/generative/generated-blocks.tsx` | Render compartido |
| `components/generative/actions-context.tsx` | `onAction` / `onContinue` |
| `messages.meta.genui` | Persistencia; sin migración de schema |
| `/api/integrations/digitalocean/*` y OAuth Google | Fuente de verdad de conexiones |

## 2. Contrato

El modelo **solo propone**:

```json
{"type":"action","id":"conectar","props":{"kind":"connect_integration","source":"digitalocean","provider":"github"}}
```

El servidor:

1. Valida `source`/`provider` contra el registro unificado (DO + Google).
2. Consulta estado real (`connected`, `pending`, `expired`,
   `disconnected`, `not_provisioned`).
3. Calcula permisos: owner/admin pueden conectar; operator puede solicitar.
4. Genera `actionId` (`act_…`), `expiresAt` (15 min) y el bloque enriquecido.
5. Persiste solo el bloque enriquecido en `messages.meta.genui`.

El modelo nunca fija `actionId`, estado, permisos, endpoints ni credenciales.

## 3. Ejecución

`POST /api/chat/actions` con `{chatId, messageId, actionId, intent, sessionId?, agentKey?}`.

- Carga la acción **persistida**; verifica chat/organización/sesión.
- Revalida vigencia, estado, rol e idempotencia.
- `connect`: owner/admin; DO aprovisiona el endpoint si falta y crea la conexión.
  Si ya existe `pending` reutiliza su enlace; si está `expired`/`revoked` pide a
  DigitalOcean `reconnect` y devuelve un enlace nuevo. Google devuelve
  `/api/oauth/google/start`.
- `request`: operator; registra la solicitud como mensaje del chat.
- Devuelve solo estado, enlace y código; nunca tokens.

## 4. UI

`ActionCard` → `ConnectIntegrationCard`:

- servicio, estado, permisos y rol;
- botón **Conectar** / **Reabrir autorización** (también para `expired`) /
  **Solicitar autorización**;
- enlace + código cuando aplica;
- polling de `/api/integrations/status` mientras está pendiente; el estado se
  confirma contra el detalle de DigitalOcean porque su listado puede ir con
  retraso;
- al quedar `connected`, botón **Continuar** que envía un mensaje con la acción y,
  si existe, la actividad/run original (`continuation`).

## 5. Validación realizada

- Conversación natural: “Necesito conectar GitHub…” → `list_integrations` →
  tarjeta `action` (DO/github, disconnected, canConnect).
- Ejecución: `POST /api/chat/actions` → `pending` con enlace y código.
- Estado: `GET /api/integrations/status` → `pending`; Gmail DO → `connected`.
- Operator: `intent=request` → `requested` y mensaje en el chat.
- Google: registro y URL de conexión soportados; la autorización externa la
  completa el usuario (no se automatiza).

## 6. Límites

- Solo `connect_integration`; `activate_agent`, misiones, presupuestos y
  operaciones quedan para la siguiente fase usando el mismo `kind`/registro.
- La autorización externa (GitHub/Google) siempre la completa la persona.
- Google Workspace directo requiere la app OAuth configurada en el servidor.
- El endpoint DO solo habilita tools de los packs configurados; conectar otro
  proveedor no añade sus tools hasta ampliar el endpoint.

## 7. Capacidades granulares (2026-12-13)

- Al conectar, la tarjeta distingue **conexión** (`status`) de **habilitación del
  agente** (`assigned`). Si `assigned:false`, ofrece **Habilitar para este agente**.
- La habilitación crea una extensión granular por integración
  (`doag-github`, etc.) con un paquete mínimo de consulta; no asigna las 100
  tools del endpoint ni toca otros agentes.
- `ensureEndpointTools` añade al endpoint solo las tools que faltan (versión
  nueva, sin borrar las existentes).
- `allowedTools` se fusiona con la asignación previa; nunca se sobrescribe.
- `github_list_auth_user_repos` requirió añadir tools al endpoint y crear la
  extensión granular; el worker ejecutó la lectura real (HTTP 200, cuenta
  `AgentMotus`).
- `list_extension_tools` y la validación de argumentos ahora envían las
  cabeceras del gateway; antes devolvían `MCP auth: HTTP authentication failed`.
- `github_discovery` queda descrito como descubrimiento público con
  `GITHUB_TOKEN` del worker, no como acceso a la cuenta conectada.
