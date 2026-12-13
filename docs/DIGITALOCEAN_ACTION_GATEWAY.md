# DigitalOcean Action Gateway gestionado por Avril

**Estado:** integrado en `main` (`83168a0`), desplegado en Convex prod
(`outstanding-swordfish-684`) y en Vercel (`app.avril.life`). El cliente final
**no necesita cuenta de DigitalOcean**: Avril administra el gateway y cada
organización recibe un actor y un endpoint propios.

> **Alcance del producto:** el usuario cliente conecta **sus cuentas** de Gmail,
> Drive, Calendar, GitHub, Notion, etc. Nunca conecta una cuenta de DigitalOcean.
> La conexión OAuth por cliente de DO quedó archivada y no es la ruta vigente.
>
> **Google Workspace MCP directo:** el código está en `main` pero queda
> **deshabilitado** en producción (sin `GOOGLE_OAUTH_CLIENT_ID`/`SECRET`). La
> ruta habilitada es este gateway gestionado.

---

## 1. Modelo

```
Cliente (empresa) ── sesión Avril ──► Avril backend ── token de servicio DO ──► control plane
                                          │                                   (endpoints/conexiones)
                                          ▼
                                      worker ── token de servicio DO ──► endpoint MCP de la organización
                                                                          └─ DO resuelve la conexión del actor
```

- **Un actor por organización**: `org-<organizationId>`, derivado server-side.
- **Un endpoint por organización**: `avril-org-<organizationId>`.
- **Credenciales de proveedor**: las custodia DigitalOcean. Avril solo guarda IDs y estado.
- **Token de servicio**: `DIGITALOCEAN_ACTION_GATEWAY_TOKEN`, solo en servidor y worker.

---

## 2. Aprovisionamiento automático

`POST /api/integrations/digitalocean/provision` (admin de la organización):

1. Si ya existe `gatewayTargets` activo para la organización, **no crea nada** (idempotente).
2. Deriva actor y nombre del endpoint del `organizationId`.
3. Selecciona tools **read-only** del catálogo para los packs configurados
   (`gmail`, Drive, Calendar, GitHub, Notion, Linear, Asana, HubSpot) y descarta
   cualquier tool sin `readOnlyHint: true`.
4. Crea el endpoint con política `deny` por defecto, `allow` solo para las tools
   seleccionadas y `action_search`, y `deny` para `action_invoke` y `action_code`.
5. Precarga las tools, descubre con MCP, guarda `gatewayTargets` y registra la
   extensión `digitalocean-action-gateway` con cuota diaria (50 por defecto).

**Respuesta:** `{ active, actorId, endpointUrl, tools, created }`.

---

## 3. Conexión y desconexión de proveedores

- `GET /api/integrations/digitalocean/providers`
  - Devuelve el catálogo completo de DigitalOcean (**1,129 servicios**), con
    búsqueda y marca de conectable según `auth_types` y las credenciales del equipo.
- `POST /api/integrations/digitalocean/connections` `{ provider, scopes? }`
  - Usa el **actor del target** (nunca el del cliente).
  - Si el proveedor exige OAuth propio (`user_oauth_app`), reutiliza
    automáticamente la credencial de equipo registrada en DigitalOcean (p. ej. Gmail).
  - Devuelve `connectUrl` + `verificationCode` una sola vez; Avril no los persiste.
  - Si falta la credencial, responde `PROVIDER_CREDENTIAL_REQUIRED` con un mensaje claro.
  - Si la conexión ya existe, devuelve su estado (`existing: true`).
- `GET /api/integrations/digitalocean/status`
  - Devuelve target y conexiones del actor: `{id, provider, status}`.
- `DELETE /api/integrations/digitalocean/connections?provider=...&connectionId=...`
  - Verifica que la conexión pertenezca al actor antes de borrarla en DigitalOcean.

En la UI: **Ajustes → Herramientas y MCPs conectados** (y también en `/agents/swarmy`),
panel **DigitalOcean Action Gateway** con *Activar integración*, *Conectar cuenta*,
*Verificar estado* y *Desconectar*.

---

## 4. Permisos, cuotas y aislamiento

| Control | Implementación |
|---|---|
| Quién activa/conecta/desconecta | Rol `admin` de la organización (revalidado en Convex) |
| Qué endpoint/actor usa la organización | `gatewayTargets` por `(organizationId, provider)`; el cliente no los envía |
| Qué tools se ejecutan | Política del endpoint: deny + allow explícito; solo read-only |
| Cuota | `integrationUsage` por org/proveedor/servicio/día; se consume antes de encolar (`config.dailyQuota` o `DOAG_DAILY_QUOTA`) |
| Aislamiento | La extensión debe coincidir con el target; el resolver revalida endpoint y actor |
| Escrituras | `action_invoke`/`action_code` denegados; tools `write` no se registran |

**Verificado en dev:** una segunda organización ve `active:false`, no puede
conectar ni borrar la conexión de la primera (`GATEWAY_NOT_PROVISIONED`), y un
actor/endpoint distinto al target se rechaza con `gateway_target_mismatch`.

---

## 5. Flujo del usuario (empresa)

1. Un admin entra a **Runs y agentes** (`/agents/swarmy`).
2. Pulsa **Activar integración**. Avril crea el endpoint de la empresa (o reutiliza el target).
3. Escribe el proveedor (`gmail`) y pulsa **Conectar cuenta**.
4. Abre el enlace, compara el **código de verificación**, autoriza en el proveedor.
5. Vuelve y pulsa **Verificar estado** hasta ver `active`.
6. Asigna la capacidad a un agente desde **Office → Equipo → Capacidades**.
7. El agente ejecuta tools read-only; el resultado queda en **Runs** con
   `provider: digitalocean`.
8. **Desconectar** elimina la conexión en DigitalOcean (no hay token en Avril).

---

## 6. Pruebas

| Suite | Cobertura |
|---|---|
| `gateway:do:check` (33) | endpoint/actor, cabeceras, filtro read-only, política, target, cuota, resolver, control plane, aprovisionamiento e idempotencia |
| `oauth:check` (63) | OAuth por organización (Google/Valeria) |
| `oauth:google:check` (23) | Google Workspace: packs, cuota, resultado |
| `google:mcp:check` (9) | Contrato de los MCP de Google |
| `extensions:check` (32) | Política y vista de extensiones |

Typecheck, build, `tsc` de Convex y deploy dev: OK.

---

## 7. Límites y pendientes

- **Límite de endpoints** del equipo DO (~50 por defecto): el aprovisionamiento
  devuelve `endpoint_limit_exceeded` sin crear nada.
- **Packs curados**: el endpoint habilita tools read-only de 8 packs; conectar
  un proveedor fuera de esos packs no añade sus tools hasta ampliar el endpoint.
  El catálogo de Ajustes sí muestra los 1,129 servicios y su disponibilidad.
- **Status admin-only**: el panel requiere rol admin; un operator no ve estado.
- **Sin escrituras**: `action_invoke` y `action_code` permanecen denegados.
- **Sin llamadas facturables** en la validación de esta fase.
- **DigitalOcean public preview**: el contrato puede cambiar.

---

## 8. Estado de producción (2026-12-13)

- Convex prod: `outstanding-swordfish-684`, migración aditiva aplicada
  (`gatewayTargets`, `integrationUsage`, `oauthConnections`, `oauthStates`).
- Vercel: `app.avril.life`, commit `83168a0`.
- Worker persistente: `vps-avril0t`, PM2 `avril-harness-worker`, mismo commit.
- Token de servicio: solo en Vercel Production y en el `.env.local` del worker;
  nunca en el navegador ni en el modelo.
- **Pendiente de verificación autenticada:** la organización de producción no
  tiene aún una conexión de proveedor autorizada; falta que un owner/admin
  conecte su cuenta desde Ajustes para ejecutar una lectura real.
