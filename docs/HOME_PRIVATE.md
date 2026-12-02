# Home privado (`/home`)

Sustituye la redirección `redirect('/start/idea')` por un panel de organizaciones.
Implementado en `feat/ux-redesign`, local, sin deploy.

## Qué muestra

- **Mis organizaciones** — tarjetas con nombre, estado, número de agentes y última actualización.
- **Abrir organización** → `/agents/office?sessionId=<id>` (ruta existente).
- **Crear organización** → `/start` (flujo de fundador: idea u oportunidad).
- **Buscador por nombre**, **filtros por estado** (Todas / Activas / Pendientes / Fallidas) y **orden**
  por última actualización o nombre.
- **Número de resultados** (`N organizaciones` o `N de M`) y **estado de "sin coincidencias"**
  con acción para limpiar filtros.
- Estados de **carga** (skeleton), **vacío** y **error** (con reintento, y banner si falla un refresco).
- Toggle **ES/EN** con persistencia en `localStorage` (`avril.home.language`).

## De dónde salen los datos

`GET /api/orchestration/sessions?limit=50` con `x-dashboard-token`.
Campos usados: `_id`, `companyName` / `chatTitle`, `status`, `agentCount`, `updatedAt`.
Es la misma consulta que ya usa Agent Office; no se añadió backend.

## Buscador, filtros y orden

Todo ocurre en memoria sobre la lista ya cargada (`lib/home-organizations.ts`), sin consultas nuevas:

- Búsqueda por nombre, insensible a mayúsculas y acentos (`Avril` encuentra `Ávril`).
- `Pendientes` agrupa `queued` y `spawning`; `Activas` = `active`; `Fallidas` = `failed`.
  `completed` solo aparece bajo `Todas` (no se pidió un chip propio).
- Orden por `updatedAt` descendente o por nombre con `Intl.Collator` (acentos quedan adyacentes).
- El recuento refleja el resultado filtrado; si no hay coincidencias se muestra un estado propio
  distinto del vacío real.

Lógica verificada con un script temporal de Node (14 casos: búsqueda, estados, combinaciones, orden, fallback de nombre).

## Bloqueos (requieren backend nuevo)

1. **No existe API de organizaciones.** La tabla `organizations` existe, pero en `main` solo hay
   `bootstrap:getDefaultOrganizationId` y `createDefaultOrganizationIfMissing`: no hay listar ni crear.
   Por eso "Mis organizaciones" se apoya en `orchestrationSessions` (cada sesión = una oficina/empresa).
   Una superficie real multi-organización necesita `organizations:listMine` + `organizations:create`.
2. **Sin scoping por wallet.** `ORCHESTRATION_DEMO_SHARED_ORG = true` (`src/lib/orchestrationDemoScope.ts`):
   todas las sesiones del org compartido son visibles para cualquier sesión. El Home lo advierte en pantalla.
   Falta filtrar por `founderWallet` / `founderUserId` o membresía.
3. **Crear organización directa.** No hay mutación para crear una organización o una sesión vacía;
   el botón delega en el flujo de fundador (`/start`). Una creación directa exige endpoint propio.
4. **Renombrar / archivar** organizaciones: no existe; no se ofrece en la UI.

## Fuera de alcance (respetado)

No se tocaron Convex, Agent Office, `app/api/orchestration/*` ni los contratos compartidos.
Único cambio fuera de `components/home` + `lib/home-copy.ts` + `app/(app)/home`: el título del
Topbar para `/home` (`Menu` → `Home`), que era incorrecto.

## Verificación

- `npx tsc --noEmit` limpio; `npm run lint` sin errores.
- `/home` responde 200; la API devuelve sesiones reales (`Avril · Swarmy`, `Harneses QA`) con los campos consumidos.
- Sin verificación visual en navegador: el Shell exige sesión WaaP y Chromium headless no funciona en este entorno.
