# Arnés de Soporte — validación y límites

**Autor original:** Kevin (`Kevin-vk1614`, rama `prueba-s01-final` @ `6277736`/`3ac1af4`).
**Consolidado en main:** `support_ticket_triage` e `incident_triage` viven en
`convex/lib/harnessActivities.ts` y se ejecutan con el arnés vendorizado
(`harness/original/support/`, ver `SOURCE.md`) vía `script/harness-original-adapters.mjs`.
**Revalidado el 2026-12-10** sobre `main` @ `8849d22`.
**Ampliado el 2026-12-13** con el contrato detallado de Kevin y su revalidación E2E en
entorno dev (`kevin-e2e-main` @ `a01a725`). La evidencia de las secciones 4 y 6 es
**histórica**: se reportó en esas fechas y no se re-ejecutó en esta consolidación.

## 1. Qué hace

El arnés toma tickets de Avril Lab, los clasifica, enmascara secretos/PII, decide
escalamiento y genera un handoff para desarrollo y un borrador de FAQ **sin enviar**.
Es determinista: sin red, sin llaves y sin modelos.

| Actividad | Origen | Qué hace |
|---|---|---|
| `support_ticket_triage` | arnés original de Kevin | Triaje de uno o varios `SupportTicketRecord` |
| `incident_triage` | adicional del Dashboard | Agrupa errores y actividades fallidas/bloqueadas del tenant en una ventana |

## 2. Contrato

El catálogo vive en `convex/lib/harnessActivities.ts` y lo comparten UI, API y Convex.
Una actividad solo existe si tiene ejecutor real en `script/harness-activity-adapters.mjs`.

### 2.1 Entradas

**`support_ticket_triage`** — campo `ticket` (JSON, objeto o arreglo). Ejemplo
sintético del formato aceptado:

```json
{
  "scope": "avril.lab.support_ticket",
  "ticketId": "LAB-20261125-A001",
  "createdAt": "2026-11-25T12:00:00.000Z",
  "email": "buyer@example.com",
  "category": "not_ready",
  "message": "Pagué el trial hace 40 minutos y sigue en espera, no está listo mi agente.",
  "stripeSessionId": "cs_test_example",
  "labSlug": null,
  "locale": "es",
  "clientIp": "203.0.113.10"
}
```

Validación en `src/lib/harnessInput.ts` (`normalizeActivityInput`): máximo 20 tickets y
60 000 caracteres; cada ticket debe ser un objeto con `message` no vacío y `ticketId`
(o el alias legado `id`). Si falla, la API rechaza la actividad con `HarnessInputError`.

**`incident_triage`**

| Campo | Tipo | Default | Rango |
|---|---|---|---|
| `lookbackHours` | número | 24 | 1–168 |
| `severity` | texto (opcional) | — | filtra por `payload.severity` |

### 2.2 Salidas

**`support_ticket_triage`** (esquema `avril.support-triage/v1`, uno por ticket):

| Campo | Significado |
|---|---|
| `category` / `severity` | p. ej. `paid_not_ready`, `refund`, `secrets_exposed`, `faq`, `no_match` |
| `mustEscalate` + `escalationReasons` | `true` siempre que no sea FAQ confirmada |
| `handoffSummary` | texto corto para "Handoff a dev" |
| `devHandoff` | síntoma redactado, `stripeSessionId`/`labSlug`, faltantes, hipótesis, siguiente paso, runbook |
| `publicReplyDraft` | solo FAQ confirmada; `requiresHumanApproval: true`, `sendStatus: "NOT_SENT"` |
| `followUpProposal` | propuesta de fila de seguimiento; nunca se escribe en Lab |
| `redactions` / `safety` | secretos enmascarados y banderas de seguridad |

Envoltorio del adaptador (lo que se guarda en Convex): `kind: "support_original"`,
`summary { tickets, valid, errors, escalated, faqResolved, critical, high, durationMs }`,
`items[]` y `logs`.

**`incident_triage`**: `kind: "support"`,
`summary { windowHours, severity, errorEvents, failedActivities, blockedActivities, groups, latestAt, scannedEvents }`,
`items[]` (grupos con `key`, `count`, `lastAt`, `examples`) y `findings[]`. Con una
ventana sin incidentes, `items` y `findings` quedan vacíos (no inventa).

## 3. Cadena real

```
UI/API  POST /api/orchestration/harness/activities   → harnessActivities (queued)
script/harness-worker.mjs                            → claim atómico
script/harness-activity-adapters.mjs                 → support_ticket_triage / incident_triage
completeHarnessActivity                              → completed | failed | blocked + evento
```

El Dashboard no ejecuta nada: solo encola y muestra. Sin worker, la actividad queda
`queued` y la UI lo indica.

## 4. Evidencia reportada por Kevin (2026-12-08/09)

| Prueba | Estado reportado | Evidencia |
|---|---|---|
| Catálogo: 4 arneses / 8 actividades, cada una con ejecutor | PASS | `npm run harness:check` 13/13 |
| Validación de input de Soporte | PASS | mismos 13/13 |
| Arnés de Soporte (lógica) | PASS | `cd harness/original/support && npm test` 60/60 |
| `support_ticket_triage` punta a punta | PASS (con nota de enmascarado) | `act_mx6ie6v6_zzzs7c` (08/12) y `act_mxfk3uw5_snib31` (09/12) |
| `incident_triage` con fallas conocidas | PASS | `act_mxffbv5j_q7co67` |
| `incident_triage` con ventana vacía | PASS | `act_mxfegpcg_gqb2nf` |
| Conectar/desconectar agente Enterprise | BLOQUEADO | Faltan `ENTERPRISE_CONNECTOR_URL` y `ENTERPRISE_CONNECTOR_TOKEN` |

Evidencia previa equivalente: `run_support_mwwspamo_7dqn7g` (2026-11-25), citada en
`docs/SWARMY_ACTIVITIES.md`.

## 5. Estado en main (revalidación 2026-12-10)

- `npm run harness:check` → **15/15 PASS**. Main añadió el arnés de Research: el catálogo
  pasó a 5 arneses y 14 actividades; las pruebas de Soporte siguen pasando.
- Los endpoints de conectar/desconectar **sí existen** en main (`agents/available`,
  `agents/connect`, `agents/disconnect` + `AddAgentDialog`), pero el bloqueo persiste:
  sin conector Enterprise configurado devuelven `CONNECTOR_NOT_CONFIGURED` (503).
- El **E2E con worker no se re-ejecutó** en esa integración: requiere un deployment
  con el esquema de main y sesión de wallet. Procedimiento en `docs/KEVIN_S01_RECOVERY.md` §6.

## 6. Revalidación E2E en entorno dev (2026-12-11, histórica)

Ejecutada por Kevin el 2026-12-11 sobre `kevin-e2e-main` contra el deployment dev
`dev:resilient-bat-513` (tenant `kevin-s01-dev`, workspace `ws_kevin_01`), con datos
sintéticos. **No se repitió en esta consolidación.**

| Prueba | Actividad / Run | Resultado reportado | Observación |
|---|---|---|---|
| `incident_triage` (ventana vacía) | `act_mxi9dlfc_ve4r4r` | PASS | 5 eventos leídos, 0 bloqueadas, 0 errores, 0 grupos. No inventó incidentes. |
| Falla controlada (`marketing_campaign` sin `NVIDIA_API_KEY`) | `act_mxi9ilqw_zcfwq4` | PASS (bloqueo esperado) | La actividad quedó `blocked` en Convex y en Runs. |
| `incident_triage` (datos conocidos) | `act_mxi9jaui_45xwqv` | PASS | 11 eventos, 1 bloqueada, 1 grupo (`marketing: marketing_campaign`). |
| `support_ticket_triage` (ticket sintético) | `act_mxi9koxp_q8wjej` | PASS | `PAID_NOT_READY`, `HIGH`, `mustEscalate: true`; contacto enmascarado; `publicReplyDraft: null`; `safety` con envío autónomo y llamadas externas en `false`. |
| Conectar / desconectar agentes | — | BLOQUEADO | Sin `ENTERPRISE_CONNECTOR_URL`/`_TOKEN`; la UI solo mostró el equipo nativo. |

**Anomalía de observabilidad detectada y corregida.** El resumen de
`harness-worker.mjs --once` reportó `blocked: 0, completed: 1` aunque la actividad
quedó correctamente en `blocked`. Causa: `finish()` incrementaba `stats.completed`
sin mirar el estado. Corregido el 2026-12-13 en `script/harness-worker.mjs` con la
lógica pura de `script/harness-worker-stats.mjs` y regresión en
`script/worker-status-counter-check.mjs`.

## 7. Límites y riesgos vigentes

- **El input de la actividad se guarda y se muestra sin enmascarar.** Solo deben asignarse tickets sintéticos o anonimizados; para reales, anonimizar antes (`scripts/anonymize-jsonl.js`). Es el riesgo más relevante para producción.
- El worker no se arranca desde el navegador.
- El arnés original no escribe en Lab, no envía correos y no procesa pagos.
- Los borradores FAQ requieren aprobación humana; `locale: en` marca `needsTranslation`.
- La base FAQ cubre 6 temas; todo lo demás escala (comportamiento intencional).
- `incident_triage` lee como máximo 500 eventos y 100 actividades `failed` y 100 `blocked`.
- No hay cancelación de una actividad `running`: si el worker muere, queda `running` hasta reasignar o reiniciar.
- Conectar/desconectar depende de un servicio externo (otro repo): no es funcional sin él. El diálogo *Add Agent* muestra el mismo texto ("No hay seats Enterprise listos") cuando falta configuración y cuando no hay seats; conviene distinguirlos.
- Avril Lab MCP (opcional) no está implementado.

## 8. Reproducir

```bash
npm install
npm run harness:check                          # catálogo y validación (15/15)
cd harness/original/support && npm test        # lógica del arnés (60/60)

# Worker contra el deployment configurado (.env.local)
npm run harness:worker:once
node script/harness-worker.mjs --once --harness=support

# Un ticket suelto, sin Dashboard
cd harness/original/support && node src/cli.js fixtures/example-ticket.json
```

## 9. Pendientes

1. **Conectar/desconectar agentes** sigue bloqueado por el conector Enterprise: requiere
   `ENTERPRISE_CONNECTOR_URL` y `ENTERPRISE_CONNECTOR_TOKEN` de un conector de staging
   autorizado (servicio aparte, repo LaunchHermes). Sin esas variables, `connect`
   responde 503.
2. Repetir el E2E de la sección 6 contra el `main` actual cuando exista un deployment
   con el esquema vigente y sesión de wallet.
3. Decidir si el input de Soporte se enmascara también al persistirse (hoy solo se
   enmascara en la salida del arnés).
