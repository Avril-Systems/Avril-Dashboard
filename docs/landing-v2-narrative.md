# Landing v2.1 — Agentic Business OS · Deck de narrativa

**Rama:** `feat/ux-redesign` (base `main`; sin merge ni despliegue)
**Última actualización:** 2026-12-01
**Alcance:** solo narrativa de la landing. No se tocan flujos internos, rutas de producto ni backend.
**Fuente única de copy:** [`lib/landing-copy.ts`](../lib/landing-copy.ts) (en / es).

---

## 0. Decisión de producto

| | Antes | Ahora |
|---|---|---|
| Categoría | Vibe Founding OS | **Agentic Business OS** |
| Trabajo central | Crear una empresa desde cero | **Dirigir el negocio y coordinar un equipo de agentes** |
| Recorrido | Opportunity Engine → Blueprint → Managed Deploy | **Organize → Direct → Operate** |
| Audiencia | Founders sin empresa | **Empresas nuevas y empresas existentes** |
| Opportunity Engine / Blueprint | El producto | **Capítulo de origen** en `/opportunity-engine` |

---

## 1. Estructura de la landing (`/`)

```
MarketingNavbar
MarketingHero          → dirección del negocio, objetivos, coordinación
MarketingThreePillars  → Organize / Direct / Operate + estados
MarketingLayers        → Dashboard / Harnesses / Lab        ← nueva
MarketingDoors         → empresa nueva / empresa existente
MarketingFooterCTA
MarketingFooter
```

`Optional Starting Points` y `Built While Building Companies` se movieron a `/opportunity-engine`.
`MarketingPricing` no se renderiza (componente y copy conservados).

---

## 2. Hero

**Eyebrow:** `Agentic Business OS` (igual en ES)

**Título** (sin cambios)
- EN: `Every agent in your company. One office.`
- ES: `Todos los agentes de tu empresa. Una oficina.`

**Descripción**
- EN: `Direct the business, not the chat. Set the objectives, divide the work, and coordinate the agents that carry it out — with people on every decision that matters.`
- ES: `Dirige el negocio, no el chat. Define los objetivos, reparte el trabajo y coordina a los agentes que lo ejecutan — con personas en cada decisión que importa.`

**CTAs:** `Open Avril` → `/home` · `How Avril works` → `#pillars`

**Badges:** `Human.tech — Identity` · `ERC-8004 — Agent registry`
> Se retiró `MCP — Interop`: el MCP público solo existe en la rama enterprise sin mergear (`mcp/`, `router/` no están en `main`). No se anuncia como disponible.

---

## 3. Pilares — el sistema

**Label:** `The system` / `El sistema`
**Título:** `Organize. Direct. Operate.` / `Organiza. Dirige. Opera.`

Leyenda bajo el título: ● `Available` / ○ `In development` (ES: `Disponible` / `En desarrollo`).

### Organize
- EN: `One office per company: the functions you staff, the agents that fill them, and who reports to whom.`
- ES: `Una oficina por empresa: las funciones que cubres, los agentes que las ocupan y quién reporta a quién.`

| Capacidad | Estado |
|---|---|
| One office per company / Una oficina por empresa | Disponible |
| Roles and reporting lines / Roles y líneas de reporte | Disponible |
| Four functions ready to staff / Cuatro funciones listas para cubrir | Disponible |
| Department teams and hierarchy / Equipos y jerarquía por departamento | En desarrollo |

### Direct
- EN: `Set the strategic intention, turn it into objectives per function, and keep the team aligned — with approvals and guardrails on every sensitive move.`
- ES: `Define la intención estratégica, conviértela en objetivos por función y mantén al equipo alineado — con aprobaciones y guardarraíles en cada movimiento sensible.`

| Capacidad | Estado |
|---|---|
| Strategic intention / Intención estratégica | Disponible |
| Objectives per function / Objetivos por función | Disponible |
| Approvals and guardrails / Aprobaciones y guardarraíles | Disponible |
| Department-level delegation / Delegación por departamento | En desarrollo |

### Operate
- EN: `Follow every run end to end, read what each agent produced, and review how the team is doing.`
- ES: `Sigue cada ejecución de principio a fin, lee lo que produjo cada agente y revisa cómo va el equipo.`

| Capacidad | Estado |
|---|---|
| Runs, handoffs and traces / Ejecuciones, handoffs y trazas | Disponible |
| Agent self-review / Auto-revisión del agente | Disponible |
| Organizational memory / Memoria organizacional | En desarrollo |
| Team evaluation / Evaluación del equipo | En desarrollo |

---

## 4. Tres capas (nueva sección)

**Label:** `Three layers` / `Tres capas`
**Título:** `Organizational intelligence, individual intelligence, infrastructure.` / `Inteligencia organizacional, inteligencia individual, infraestructura.`

| Capa | Rol | Estado |
|---|---|---|
| **Dashboard** | Inteligencia organizacional — la oficina desde la que diriges: equipo, objetivos, ejecuciones, decisiones pendientes de una persona. | Disponible |
| **Harnesses** | Inteligencia individual — cada agente es un arnés con su misión, herramientas y lecciones, y declara cómo sabe lo que sabe. | Disponible |
| **Lab** | Infraestructura — donde se aprovisionan y corren los agentes: entornos, runtime y despliegue. | En desarrollo |

---

## 5. Dos puertas (sin cambios de fondo)

**Label:** `Who it's for` / `Para quién es`
**Título:** `A new company or an existing one. Same office.` / `Una empresa nueva o una que ya existe. La misma oficina.`

- **Starting something new** → `Start from an idea` → `/start/idea`
- **Already running** → `Open Avril` → `/home`

---

## 6. Footer CTA y footer

**Título:** `Open your office.` / `Abre tu oficina.`
**CTAs:** `Open Avril` → `/home` · `Start from an idea` → `/start/idea`

**Tagline:** `Avril is an Agentic Business OS: one office to organize, direct, and operate teams of agents.`
**Producto:** Agent Office · Orchestration · Runs · Lab · Opportunity Engine

---

## 7. `/opportunity-engine` (capítulo de origen)

La página dejó de ser un holding vacío: hospeda el contenido que se movió de la landing.

- **Header:** `Opportunity Engine` · `Where Avril started.` / `Donde empezó Avril.`
- **Optional starting points:** Opportunity Engine → `/get-started` · Business Blueprint → `/start/idea`
- **Built while building companies:** la historia del generador de empresas, sin CTA a sí misma
- **Cierre:** `The full origin story is still being organized. Back soon.` / `La historia completa todavía se está organizando. Vuelve próximamente.`

---

## 8. Disponible vs. en desarrollo — evidencia

| Afirmación de la landing | Qué la respalda en `main` |
|---|---|
| Una oficina por empresa | `orchestrationSessions` con `companyName`; Agent Office |
| Roles y líneas de reporte | `orchestrationAgents.role` + `parentAgentKey` |
| Cuatro funciones listas | Arneses `support`, `b2b`, `prospecting`, `marketing` (`src/modules/agents`) |
| Intención estratégica | Tabla `intentions` (`scope: 'strategic'`), `docs/S05_INTENT.md` |
| Objetivos por función | `intentions` con `scope: 'harness'` |
| Aprobaciones y guardarraíles | Flujo propuesta + confirmación; `orchestrationSwarmGuardrails` |
| Ejecuciones, handoffs y trazas | `/agents/swarmy`, `src/lib/handoffChain.ts`, `orchestrationEvents` |
| Auto-revisión del agente | Metacognición v0.1 (`docs/S06_METACOGNITION.md`) |
| Dashboard / Harnesses | `app/(app)/agents/office`, `src/modules/agents` |
| **Departamentos, memoria organizacional, evaluación de equipo, Lab** | **No implementados** → marcados `In development` |

**No se anuncia** (a propósito): agentes externos vía MCP, `mcp.app.avril.life`, delegación F2/F3, Lab como producto, pricing.

---

## 9. Pendiente para la siguiente etapa

1. **Home y onboarding:** `/home` redirige a `/start/idea`; el CTA «Abrir Avril» aterriza en el flujo viejo.
2. **Navegación de producto:** `Mis organizaciones` y `Crear organización` no tienen ruta todavía.
3. **Pricing:** reactivar cuando exista el nuevo modelo comercial.
4. **`/opportunity-engine`:** reemplazar la nota de cierre por la historia completa.
5. **Lab:** convertir la capa de infraestructura en superficie de producto antes de marcarla disponible.
