# Home privado (`/home`)

Sustituye la redirección `redirect('/start/idea')` por un panel de organizaciones.
Implementado en `feat/ux-redesign`, local, sin deploy.

## Qué muestra

- **Mis organizaciones** — tarjetas con nombre, estado, número de agentes y última actualización.
- **Abrir organización** → `/agents/office?sessionId=<id>` (ruta existente).
- **Crear organización** → `/start` (flujo de fundador: idea u oportunidad).
- Estados de **carga** (skeleton), **vacío** y **error** (con reintento, y banner si falla un refresco).
- Toggle **ES/EN** con persistencia en `localStorage` (`avril.home.language`).

## De dónde salen los datos

`GET /api/orchestration/sessions?limit=50` con `x-dashboard-token`.
Campos usados: `_id`, `companyName` / `chatTitle`, `status`, `agentCount`, `updatedAt`.
Es la misma consulta que ya usa Agent Office; no se añadió backend.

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
