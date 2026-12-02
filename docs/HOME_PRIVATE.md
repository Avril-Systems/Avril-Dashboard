# Home privado (`/home`)

Panel de trabajo con tres secciones: **Organizations**, **Connected Agents** y **Harness Library**.
Implementado en `feat/ux-redesign`, local, sin deploy.

## Navegación

Pestañas con `role="tablist"` (flechas, Home/End, `#organizations` / `#agents` / `#harnesses` en la URL).
Los paneles se mantienen montados con `hidden`, así no se pierde el filtrado al cambiar de pestaña.

## 1. Organizations (datos reales)

- **Mis organizaciones** — nombre, estado, agentes y última actualización.
- **Buscador** por nombre, insensible a mayúsculas y acentos.
- **Filtros**: Todas / Activas (`active`) / Pendientes (`queued` + `spawning`) / Fallidas (`failed`).
  `completed` solo aparece bajo «Todas».
- **Orden**: última actualización (desc) o nombre (`Intl.Collator`).
- **Recuento** (`N organizaciones` / `N de M`) y estado de «sin coincidencias».
- Estados de **carga**, **vacío** y **error** (con reintento).
- **Abrir organización** → `/agents/office?sessionId=<id>`.
- **Crear organización** → `/start` (flujo de fundador).

Datos: `GET /api/orchestration/sessions?limit=50` con `x-dashboard-token`. Misma consulta que Agent Office.
El filtrado y el orden son locales, sobre la lista ya cargada (`lib/home-organizations.ts`).

## 2. Connected Agents (solo interfaz)

OpenClaw, Hermes y DeepSeek Harness. Cada tarjeta muestra runtime, estado **Not connected** y acciones
**Connect** / **Manage** deshabilitadas.

> No hay conexiones simuladas ni estado persistido: es la estructura de la interfaz, y la nota de la
> sección lo dice explícitamente.

**Bloqueo:** no existe registro de agentes externos (la rama enterprise con el conector Hermes y MCP no
está mergeada a `main`). Para que esta sección funcione hace falta:
`connectedAgents:list` / `connect` / `disconnect` en Convex + conector por runtime (seat, bridge y MCP).

## 3. Harness Library (catálogo real, uso externo pendiente)

Marketing, Prospecting, B2B y Support. Cada tarjeta lista sus capacidades leyendo
`HARNESS_CATALOG` (`convex/lib/harnessActivities.ts`), la misma fuente que valida la asignación de
actividades, así que el catálogo no se desincroniza de lo que realmente se ejecuta.
Las tarjetas muestran las dos vías —**Avril runtime** y **External agents**— y la sección aclara cuál está activa.

**Bloqueo:** reutilizar arneses desde agentes externos requiere exponer el catálogo por MCP
(también en la rama enterprise sin mergear). Hoy solo corre en el runtime nativo.

## Fuera de alcance (respetado)

Sin cambios en Convex, Agent Office, MCP, Swarmy S01 ni componentes de los estudiantes.

## Verificación

- `npx tsc --noEmit` limpio; `npm run lint` sin errores.
- Los tres paneles renderizan en SSR (pestaña activa + 2 paneles ocultos), con las capacidades reales
  del catálogo (`github_discovery`, `support_ticket_triage`, `marketing_campaign`, `account_qualification`).
- Lógica de búsqueda/filtros/orden verificada con 14 casos en un script temporal de Node.
- Sin revisión visual: el Shell exige sesión WaaP y el Chromium headless de este entorno no renderiza.
