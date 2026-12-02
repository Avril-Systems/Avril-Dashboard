# Landing v2 — Agentic Business OS · Deck de narrativa

**Estado:** implementado el 2026-12-01. Este documento queda como registro de las decisiones de copy.
**Alcance acordado:** solo narrativa de la landing. No se tocan rutas de producto, funnel, onboarding ni workspace.
**Fuente única de copy:** [`lib/landing-copy.ts`](../lib/landing-copy.ts) (en / es).

### Decisiones aprobadas
- **Hero:** «Every agent in your company. One office.» («Todos los agentes de tu empresa. Una oficina.»).
- **Badges:** Human.tech · MCP · ERC-8004.
- **Menú:** «Opportunity Engine» en EN, «Motor de oportunidades» en ES.
- **Pricing:** oculto (componente y copy conservados, sin renderizar).
- **Navegación de producto** (`Home`, `Mis organizaciones`, `Crear organización`): diferida al rediseño del Home.

---

## 0. Resumen del pivote

| | Antes | Ahora |
|---|---|---|
| Categoría | Vibe Founding OS | **Agentic Business OS** |
| Trabajo central | Crear una empresa desde cero | **Organizar y dirigir un equipo de agentes** |
| Recorrido | Opportunity Engine → Blueprint → Managed Deploy | **Organize → Direct → Operate** |
| Audiencia | Founders sin empresa | **Empresas nuevas y empresas existentes** |
| Opportunity Engine / Blueprint | El producto | **Funcionalidades opcionales** |

La historia anterior no se borra: se reubica como **origen** en `/opportunity-engine`.

---

## 1. Navegación

### Landing navbar (esta pasada)

| EN | ES | Destino |
|---|---|---|
| Landing | Inicio | `/` |
| Opportunity Engine | Opportunity Engine | `/opportunity-engine` (nueva) |
| Sign in | Iniciar sesión | acción wallet (ya existe) |

### Menú de producto (siguiente etapa — NO se toca ahora)

Tu sitemap: `Home` · `Mis organizaciones` · `Crear organización` · `Explorar oportunidades` · `Abrir organización`.

Mapeo de lo que ya existe hoy, para no inventar rutas:

| Item | Ruta existente | Estado |
|---|---|---|
| Home | `/home` | existe (hoy redirige a `/start/idea`) |
| Mis organizaciones | — | **no existe**, va en el rediseño del Home |
| Crear organización | — | **no existe**, va en el rediseño del Home |
| Explorar oportunidades | `/get-started` | existe |
| Abrir organización | `/agents/office` | existe |

Los tres que no existen quedan fuera de esta pasada a propósito: enlazarlos hoy produce 404.

---

## 2. Hero

**Eyebrow:** `Agentic Business OS`

**Título (aprobado)**
- EN: `Every agent in your company. One office.`
- ES: `Todos los agentes de tu empresa. Una oficina.`

**Alternativas descartadas**
1. EN `The operating system for teams of agents.` / ES `El sistema operativo para equipos de agentes.`
2. EN `From one agent to a company-wide team.` / ES `De un agente a un equipo de toda la empresa.`
3. EN `Run your company with a team of agents.` / ES `Dirige tu empresa con un equipo de agentes.`

**Subtítulo**
- EN: `Organize your agents into a team, direct what they work on, and keep every decision under human control. For companies you're starting and companies already running.`
- ES: `Organiza a tus agentes en un equipo, dirige en qué trabajan y mantén cada decisión bajo control humano. Para empresas que empiezas y empresas que ya operan.`

**CTAs**
- Primario: EN `Open Avril` / ES `Abrir Avril` → `/home` (entrada central a la app, como pediste)
- Secundario: EN `How Avril works` / ES `Cómo funciona Avril` → `#pillars` (ancla, sin ruta nueva)

**Badges de stack** (antes: OpenClaw / Human.tech / 3-Swarm, vocabulario interno de implementación)
- EN/ES: `Human.tech — Identity` · `MCP — Interop` · `ERC-8004 — Agent registry`
- Aprobado y aplicado también como fallback en `lib/avril-tokens.ts`.

---

## 3. Pilares → el sistema

**Label:** EN `The system` / ES `El sistema`
**Título:** EN `Organize. Direct. Operate.` / ES `Organiza. Dirige. Opera.`

### 01 · Organize
- EN description: `See your whole agent team in one place: roles, hierarchy, and who reports to whom, company by company.`
- ES description: `Ve todo tu equipo de agentes en un solo lugar: roles, jerarquía y quién reporta a quién, empresa por empresa.`
- Features EN: `One office per company` · `Roles and hierarchy` · `Native and external agents` · `Human authority at the root`
- Features ES: `Una oficina por empresa` · `Roles y jerarquía` · `Agentes nativos y externos` · `Autoridad humana en la raíz`

### 02 · Direct
- EN description: `Set the intent, and let the orchestrator route the work — with approvals and guardrails on every sensitive move.`
- ES description: `Define la intención y deja que el orquestador reparta el trabajo, con aprobaciones y guardarraíles en cada movimiento sensible.`
- Features EN: `Strategic intentions` · `Orchestrator routing` · `Approvals and guardrails` · `Pause, reassign, or stop`
- Features ES: `Intenciones estratégicas` · `Enrutamiento del orquestador` · `Aprobaciones y guardarraíles` · `Pausar, reasignar o detener`

### 03 · Operate
- EN description: `Follow every run, read what each agent produced, and bring in agents you already run somewhere else.`
- ES description: `Sigue cada ejecución, lee lo que produjo cada agente y conecta agentes que ya corres en otro lado.`
- Features EN: `Runs and traces` · `Activity results` · `External agents over MCP` · `Agent self-review`
- Features ES: `Ejecuciones y trazas` · `Resultados por actividad` · `Agentes externos vía MCP` · `Auto-revisión del agente`

> Iconos: los del embudo viejo (Radar / Sparkles / Rocket) se sustituyeron por `Network` / `Compass` / `Activity` (lucide) — misma identidad visual, sin tocar shaders.

---

## 4. Dos puertas (nueva sección)

**Label:** EN `Who it's for` / ES `Para quién es`
**Título:** EN `A new company or an existing one. Same office.` / ES `Una empresa nueva o una que ya existe. La misma oficina.`

### A · Starting something new
- EN: `Avril stays with you from the first idea to a staffed office: define the offer, map the roles, and open the doors with a team of agents already in place.`
- ES: `Avril te acompaña desde la primera idea hasta una oficina con personal: define la oferta, mapea los roles y abre las puertas con un equipo de agentes ya en su sitio.`
- CTA: EN `Start from an idea` / ES `Empezar desde una idea` → `/start/idea` (flujo existente, sin cambios)

### B · Already running
- EN: `Bring the operation you already have. Put each function under an agent, direct the team from one office, and keep humans on every decision that matters.`
- ES: `Trae la operación que ya tienes. Pon cada función bajo un agente, dirige al equipo desde una oficina y mantén a las personas en cada decisión que importa.`
- CTA: EN `Open Avril` / ES `Abrir Avril` → `/home`

---

## 5. Puntos de partida opcionales (conserva Opportunity Engine y Blueprint)

**Label:** EN `Optional starting points` / ES `Puntos de partida opcionales`
**Título:** EN `You don't have to arrive with an idea — or with a company.` / ES `No tienes que llegar con una idea — ni con una empresa.`

### Opportunity Engine
- EN: `Scan market signals and surface business opportunities worth a closer look.`
- ES: `Escanea señales de mercado y saca a la luz oportunidades de negocio que merecen una mirada más cerca.`
- CTA: EN `Explore opportunities` / ES `Explorar oportunidades` → `/get-started`

### Business Blueprint
- EN: `Turn an opportunity or your own idea into an offer, an audience, and the agent roles needed to run it.`
- ES: `Convierte una oportunidad o tu propia idea en una oferta, una audiencia y los roles de agentes necesarios para operarla.`
- CTA: EN `Build from my idea` / ES `Construir desde mi idea` → `/start/idea`

---

## 6. Banda de origen (nueva sección corta)

**Eyebrow:** EN `How we got here` / ES `Cómo llegamos aquí`
**Título:** EN `Built while building companies.` / ES `Construido construyendo empresas.`
**Cuerpo:**
- EN: `Avril started as a company generator: find the signal, write the blueprint, deploy the company. Building that deploy is what showed us the real work — running a team of agents day after day. Opportunity Engine and Business Blueprint are still here. The operating system is what came next.`
- ES: `Avril empezó como un generador de empresas: encontrar la señal, escribir el blueprint, desplegar la empresa. Construir ese despliegue fue lo que nos mostró el trabajo real: dirigir un equipo de agentes todos los días. Opportunity Engine y Business Blueprint siguen aquí. El sistema operativo es lo que vino después.`
**Enlace:** EN `Read the origin story →` / ES `Leer la historia de origen →` → `/opportunity-engine`

---

## 7. Footer CTA

**Eyebrow:** `Agentic Business OS`
**Título:** EN `Open your office.` / ES `Abre tu oficina.`
**Descripción:** EN `Organize the team, set the direction, and keep humans on the decisions that matter.` / ES `Organiza al equipo, marca la dirección y mantén a las personas en las decisiones que importan.`
**CTAs:** EN `Open Avril` / ES `Abrir Avril` → `/home` · EN `Start from an idea` / ES `Empezar desde una idea` → `/start/idea`

---

## 8. Footer

**Tagline:** EN `Avril is an Agentic Business OS: one office to organize, direct, and operate teams of agents.` / ES `Avril es un Agentic Business OS: una oficina para organizar, dirigir y operar equipos de agentes.`

**Grupos**
| Producto | Compañía | Legal |
|---|---|---|
| Agent Office → `#pillars` | About → `#` | Privacy → `#` |
| Orchestration → `#pillars` | Blog → `#` | Terms → `#` |
| Runs → `#pillars` | | |
| Opportunity Engine → `/opportunity-engine` | | |

**Copyright:** EN `Avril — Agentic Business OS. All rights reserved.` / ES `Avril — Agentic Business OS. Todos los derechos reservados.`

---

## 9. Página `/opportunity-engine` (Vuelve próximamente)

Ruta nueva, dentro de `(marketing)` para heredar `LanguageProvider` y la identidad visual. Sin tocar nada existente.

**Eyebrow:** `Opportunity Engine`
**Título:** EN `Back soon.` / ES `Vuelve próximamente.`
**Cuerpo:**
- EN: `We're reorganizing this part of Avril's story. The original company-building vision — market signals, business blueprints, managed deploy — will live here.`
- ES: `Estamos reorganizando esta parte de la historia de Avril. Aquí vivirá la visión original de construir empresas: señales de mercado, business blueprints y deploy gestionado.`
**Enlace:** EN `Back to landing` / ES `Volver al inicio` → `/`

---

## 10. Pricing

Se **oculta**, no se borra. `MarketingPricing` deja de renderizarse en la landing y el bloque `pricing` de `landing-copy.ts` se conserva intacto para cuando definas el modelo comercial. Cero riesgo de romper tipos.

---

## 11. Mapa de implementación (aplicado)

| Archivo | Acción |
|---|---|
| [`lib/landing-copy.ts`](../lib/landing-copy.ts) | nuevo copy `nav`, `hero`, `pillars`, `doors`, `optional`, `heritage`, `footerCta`, `footer`. `pricing` intacto pero sin render |
| [`components/marketing/landing-page.tsx`](../components/marketing/landing-page.tsx) | orden: navbar → hero → pillars → doors → optional → heritage → footerCta → footer. `MarketingPricing` fuera |
| [`components/marketing/marketing-navbar.tsx`](../components/marketing/marketing-navbar.tsx) | links Landing / Opportunity Engine + Sign in |
| [`components/marketing/marketing-three-pillars.tsx`](../components/marketing/marketing-three-pillars.tsx) | iconos nuevos (Network / Compass / Activity) |
| `components/marketing/marketing-doors.tsx` | **nuevo** — sección 4 |
| `components/marketing/marketing-heritage.tsx` | **nuevo** — sección 6 (puede absorber la 5) |
| `app/(marketing)/opportunity-engine/page.tsx` + componente | **nuevo** — sección 9 |
| `lib/avril-tokens.ts` (opcional) | badges de stack del hero |

**Sin cambios:** `/start`, `/start/idea`, `/get-started`, `/home`, `/agents/*`, `Sidebar`, `convex/`, shaders y paleta.

**Verificación:** `npx tsc --noEmit`, `npm run lint`, y revisión visual en `npm run dev`.

---

## 12. Pendiente para la siguiente etapa

1. **Home y onboarding:** rediseñar el Home como entrada central. Hoy `/home` redirige a `/start/idea`, así que el CTA «Abrir Avril» aterriza en el flujo viejo.
2. **Navegación de producto:** `Mis organizaciones` y `Crear organización` no tienen ruta todavía; no se enlazan para no producir 404.
3. **Pricing:** reactivar `MarketingPricing` cuando exista el nuevo modelo comercial.
4. **Contenido de `/opportunity-engine`:** sustituir el «Vuelve próximamente» por la historia completa (Opportunity Engine → Blueprint → Managed Deploy).
