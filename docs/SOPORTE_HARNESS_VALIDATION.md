# Arnés de Soporte — validación y límites

**Autor original:** Kevin (`Kevin-vk1614`, rama `prueba-s01-final` @ `6277736`/`3ac1af4`).
**Consolidado en main:** `support_ticket_triage` e `incident_triage` viven en
`convex/lib/harnessActivities.ts` y se ejecutan con el arnés vendorizado
(`harness/original/support/`) vía `script/harness-original-adapters.mjs`.
**Revalidado el 2026-12-10** sobre `main` @ `8849d22`.

## 1. Qué hace

El arnés toma tickets de Avril Lab, los clasifica, enmascara secretos/PII, decide
escalamiento y genera un handoff para desarrollo y un borrador de FAQ **sin enviar**.
Es determinista: sin red, sin llaves y sin modelos.

| Actividad | Origen | Qué hace |
|---|---|---|
| `support_ticket_triage` | arnés original de Kevin | Triaje de uno o varios `SupportTicketRecord` |
| `incident_triage` | adicional del Dashboard | Agrupa errores y actividades fallidas/bloqueadas del tenant en una ventana |

## 2. Contrato

- **Entrada** `support_ticket_triage`: campo `ticket` (objeto o arreglo). Máx. 20 tickets y 60 000 caracteres; cada uno con `message` y `ticketId` (o el alias `id`). Validación en `src/lib/harnessInput.ts`.
- **Entrada** `incident_triage`: `lookbackHours` (1–168, default 24) y `severity` opcional.
- **Salida** `support_ticket_triage`: `category`, `severity`, `mustEscalate`, `escalationReasons`, `handoffSummary`, `devHandoff`, `publicReplyDraft` (solo FAQ confirmada, `sendStatus: NOT_SENT`), `followUpProposal`, `redactions`.
- **Salida** `incident_triage`: `summary { windowHours, severity, errorEvents, failedActivities, blockedActivities, groups, latestAt, scannedEvents }`, `items[]`, `findings[]`. Ventana vacía ⇒ listas vacías (no inventa).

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
- El **E2E con worker no se re-ejecutó** en esta integración: requiere un deployment
  con el esquema de main y sesión de wallet. Procedimiento en `docs/KEVIN_S01_RECOVERY.md` §6.

## 6. Límites y riesgos vigentes

- **El input de la actividad se guarda y se muestra sin enmascarar.** Solo deben asignarse tickets sintéticos o anonimizados; para reales, anonimizar antes (`scripts/anonymize-jsonl.js`). Es el riesgo más relevante para producción.
- El worker no se arranca desde el navegador.
- El arnés original no escribe en Lab, no envía correos y no procesa pagos.
- Los borradores FAQ requieren aprobación humana; `locale: en` marca `needsTranslation`.
- `incident_triage` lee como máximo 500 eventos y 100 actividades por estado.
- No hay cancelación de una actividad `running`: si el worker muere, queda `running` hasta reasignar o reiniciar.
- Conectar/desconectar depende de un servicio externo (otro repo): no es funcional sin él.

## 7. Reproducir

```bash
npm install
npm run harness:check                     # catálogo y validación (15/15)
cd harness/original/support && npm test   # lógica del arnés (60/60)

# Worker contra el deployment configurado (.env.local)
npm run harness:worker:once
node script/harness-worker.mjs --once --harness=support
```
