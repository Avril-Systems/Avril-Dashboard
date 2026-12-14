# P0 — Línea base e instrumentación de Avril Harness

**Fase:** P0 del plan [`docs/harness-runtime-2.0/05-plan-incremental.md`](../../docs/harness-runtime-2.0/05-plan-incremental.md).
**Estado:** ejecutada y reproducible. **No** toca el camino vivo, no despliega, no crea bases de datos, no hace llamadas facturables.

---

## 1. Qué hace y qué no hace

P0 responde a una pregunta concreta: *¿podemos medir el comportamiento actual, de forma reproducible, antes de mover una línea del runtime?*

**Hace:**

- Define un **contrato de traza** versionado (`p0.1`) con eventos encadenados por hash.
- Define **tres flujos separados**: telemetría operacional, provenance del conocimiento y auditoría verificable de acciones.
- Reutiliza el presupuesto, la estimación y el costo **reales** del repo (`TurnBudget`, `readMemoryConfig`, `inferenceCostUsd`) en lugar de reimplementarlos.
- Ejecuta **6 escenarios / 9 variantes** sin red: los eventos son datos; el presupuesto sí es el real.
- Publica una **línea base reproducible** (`baseline/baseline.json` + `baseline/baseline.md`) con digests que se pueden verificar.
- Registra los **problemas conocidos** de presupuesto, delegación, capacidades y agotamiento de contexto.

**No hace:**

- No instrumenta todavía `POST /api/chat/respond` (eso es P2, con flag y paridad de trazas).
- No llama a ningún modelo, no escribe en Convex, no ejecuta actividades.
- No mide "si el modelo acierta": mide si la evidencia está disponible en el contexto (techo determinista).
- No usa precios de proveedor: usa precios ilustrativos declarados por escenario.

---

## 2. Reutilización de la instrumentación existente

| Módulo existente | Qué se reutiliza | Dónde |
|---|---|---|
| `src/modules/memory/budget.ts` | `TurnBudget`, `withAuthorizedTurnBudget` | `lib/recorder.mjs` |
| `src/modules/memory/config.ts` | `readMemoryConfig` (defaults reales) | `lib/recorder.mjs` |
| `src/modules/memory/cost.ts` | `inferenceCostUsd` (misma fórmula que producción) | `lib/usage.mjs` |
| `src/modules/memory/context.ts` | `estimateTokens` (vía budget) | indirecto |
| `docs/AGENT_HARNESS_EVOLUTION.md` / `docs/I02_ROOTROUTER_EXPERIMENT.md` | cifras documentadas y problemas P1–P11 | escenarios S1, S2, S5, S6 |

Node 22.23 ejecuta los `.ts` con *type stripping* nativo, así que P0 importa los módulos reales sin build ni transpilador.

---

## 3. Los tres flujos (no son el mismo registro)

| Flujo | Archivo | Contiene | No contiene | Para qué |
|---|---|---|---|---|
| **Telemetría** | `lib/trace.mjs` → `out/traces/**/*.jsonl` | eventos con payload, tokens, latencia, hashes | juicios de valor | Depurar y comparar |
| **Provenance** | `lib/provenance.mjs` → `out/provenance/*.jsonl` | unidades de conocimiento: origen, autoría, temporalidad, evidencia, derivación | contenido crudo (solo hash) | Saber de dónde sale cada afirmación |
| **Auditoría** | `lib/audit.mjs` → `out/audit/**/*.jsonl` | acción, actor, target, argsHash, resultHash, cadena | contenido, tokens, prompts | Demostrar qué se ejecutó |

**Anclaje criptográfico:** `anchorRoot()` está detrás de un puerto. `provider: 'none'` es el default; `provider: 'celo'` está declarado y **no implementado**, sin red ni costo. Si se habilita, solo se ancla el `rootHash` de la cadena.

**Por qué separados:** un DPA empresarial no permite que la misma tabla que guarda métricas de uso guarde contenido; y una auditoría que mezcla payloads deja de ser exportable. La separación no es estética: es requisito de producto.

---

## 4. Métricas

Seis familias, definidas en `lib/metrics.mjs`:

1. **Recuperación** — `retrieval.availability`: proporción de sondas cuya evidencia esperada está disponible en el contexto ensamblado. Es el techo determinista: si no está, el fallo es seguro.
2. **Continuidad** — `continuity.reexecutedToolCalls`, `duplicateEffectRisk`, `knowledgePreserved`: re-ejecución tras una interrupción y decisiones que sobreviven.
3. **Objetivos** — `objectives.completionRate`: checklist con evidencia verificable (unidad registrada o acción ejecutada), con `requiresFreshness` para exigir que la acción use una unidad vigente.
4. **Obsolescencia** — `staleness.staleRate`: acciones que usan una unidad fuera de su intervalo `[validFrom, validTo)`.
5. **Costo** — tokens de entrada/salida/caché y USD por objetivo, con precios declarados.
6. **Contexto** — tokens de entrada, prompt máximo, utilización del presupuesto, agotamientos, factor de repetición y desglose por componente.

---

## 5. Escenarios

| ID | Problema conocido | Variantes | Evidencia | Qué demuestra |
|---|---|---|---|---|
| `s1-context-exhaustion` | agotamiento de contexto | default | reconstruida (MotusDAO) | 40.640 tok en 3 llamadas; 4.ª inferencia bloqueada por reserva; factor de repetición 2,02 |
| `s2-interruption-continuity` | continuidad tras interrupción | checkpoint-missed / checkpoint-ok | reconstruida | sin checkpoint: 1 tool re-ejecutada y decisión perdida; con checkpoint: 0 y 1 |
| `s3-stale-decision` | información obsoleta | default | sintética | acción con precio derogado; tasa de obsolescencia 100% |
| `s4-delegation-budget` | presupuesto de delegación | default | reconstruida | familia 60k con tope del padre 48k y **cero** agotamientos; profundidad 2 rechazada |
| `s5-capability-discovery` | descubrimiento de capacidades | catalog-textual / native-tools | reconstruida | 24.500 tok y fallo vs 25.000 tok y éxito: menos tokens ≠ más éxito |
| `s6-retrieval-long-history` | pérdida de recuperación | summary-only / window-hit | sintética | addendum en 300 mensajes: 0/3 disponible; control positivo 3/3 |

Cada escenario declara sus **aserciones**; el runner marca `reproduced: true` solo si todas pasan. La línea base actual: **9/9 variantes reproducidas, 0 errores de integridad**.

---

## 6. Cómo ejecutar

```bash
npm run p0:baseline   # genera baseline/ (versionado) y out/ (artefactos desechables)
npm run p0:verify     # re-ejecuta y compara hashes/métricas contra la línea base
npm run p0:test       # 10 pruebas (hash, auditoría, provenance, métricas, determinismo)

node harness/runtime-p0/cli.mjs list
node harness/runtime-p0/cli.mjs run --scenario s3-stale-decision
```

`p0:verify` lee `baseline/baseline.json` y falla con exit 1 si cambia un digest o una métrica. Es el guardián de reproducibilidad que P1 debe mantener en CI.

`out/` contiene trazas, provenance y auditoría completas de la última corrida; está ignorado por git y se regenera con `p0:baseline`.

---

## 7. Límites (explícitos)

- **No hay modelo.** "Recuperación" es disponibilidad de evidencia; el acierto del modelo no se mide en P0.
- **S1 y S4 reconstruyen cifras documentadas**, no son capturas nuevas; el desglose por componente de S1 es la reconstrucción publicada en el documento de evolución del harness.
- **Los precios son ilustrativos** (0,20/0,02/0,80 USD por millón). Reproducen la fórmula, no la factura.
- **S5 y S6 son sintéticos**: demuestran la métrica y la mecánica, no una tasa poblacional.
- **No hay todavía trazas de producción.** El primer turno real instrumentado llegará en P2 (flag `HARNESS_TRACE=shadow`).

---

## 8. Decisiones registradas en P0

1. **RootRouter se mantiene como infraestructura de contexto independiente.** No se duplica ni se absorbe. La integración será por un puerto (`ContextSelectionProvider`) contra el servicio/SDK externo. Esto **reclasifica** la recomendación de "vendorizar el selector" del documento 04: queda como no adoptada.
2. **El criterio principal es continuidad y ejecución longitudinal**; el ahorro de tokens es una consecuencia y se reporta como métrica secundaria.
3. **Provenance desde el diseño**: toda unidad declara origen, autoría, temporalidad, evidencia y derivación.
4. **Tres flujos separados** (telemetría, provenance, auditoría) y anclaje opcional en Celo detrás de un puerto, deshabilitado por defecto.

Ver [`docs/harness-runtime-2.0/adr/0001-p0-decisions.md`](../../docs/harness-runtime-2.0/adr/0001-p0-decisions.md).

---

## 9. Recomendaciones para P1

En [`P1-RECOMMENDATIONS.md`](P1-RECOMMENDATIONS.md): 12 recomendaciones concretas, con criterio de aceptación, derivadas de lo que la línea base mostró.
