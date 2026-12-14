# 06 — Propuesta de benchmarks longitudinales empresariales

**Tesis:** los benchmarks existentes miden **episodios** (una tarea, una conversación, un ticket) o **envejecimiento de memoria sintética**. Ninguno mide lo que Avril Harness vende: **sostener un proceso de negocio durante semanas o meses, con obligaciones, decisiones que cambian de vigencia y obligación de demostrar qué pasó**.

Este documento propone el constructo, los escenarios, las métricas y el arnés mínimo para medirlo. Está pensado para publicarse como artefacto open source: es la mejor prueba de la tesis del producto y, además, el instrumento para decidir si el contexto v2 mejora algo.

---

## 1. Por qué los benchmarks actuales no sirven (y qué sí se puede reutilizar)

| Familia | Ejemplos | Qué mide | Por qué no cubre el proceso |
|---|---|---|---|
| Memoria / contexto largo | LongMemEval, LoCoMo, MemoryAgentBench, ∞Bench, RULER, NIAH, NoLiMa, MSC, GroupChat-Bench | Recuperar información de un historial o documento | Verdad = respuesta textual; sin acciones, sin obligaciones, sin consecuencia operativa |
| Agentes episódicos | τ-bench, τ²-bench, AgentBench, WebArena, GAIA, SWE-bench, OSWorld, BFCL, TheAgentCompany | Resolver una tarea con herramientas | Un episodio, un estado final; el "mundo" se resetea |
| Empresa episódica | AutomationBench, OfficePrism, EnterpriseBench | Un workflow o una función empresarial | Sin supersesión a lo largo de meses; sin handoff |
| Long-horizon / fiabilidad | Beyond pass@1, How Fast Do Agents Rot?, Vending-Bench, METR | Decaimiento con horizonte | Miden **pasos** y éxito; no estado versionado ni auditoría |
| Envejecimiento de memoria | AgingBench | Compresión, interferencia, revisión, mantenimiento sobre memoria sintética | No hay obligaciones, autoridad ni consecuencia contractual |

**Lo que sí se reutiliza (y hay que citar, no reinventar):**

- `pass^k` de τ-bench como definición de consistencia entre réplicas ([τ-bench](https://arxiv.org/abs/2406.12045)).
- RDC/VAF/GDS/MOP de "Beyond pass@1" como curvas de decaimiento y punto de meltdown ([arXiv:2603.29231](https://arxiv.org/abs/2603.29231)).
- El hallazgo de "How Fast Do Agents Rot?" de que la degradación la gobierna el **número de pasos**, no la longitud del contexto ([arXiv:2609.01660](https://arxiv.org/abs/2609.01660)) — por eso el benchmark manipula horizonte, no tamaño de prompt.
- Los 4 mecanismos de AgingBench (compresión, interferencia, revisión, mantenimiento) como ejes de inyección de shocks ([arXiv:2605.26302](https://arxiv.org/abs/2605.26302)).
- La distinción **transcript vs outcome** y las tres familias de graders de Anthropic ([Demystifying evals](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)).
- Las convenciones semánticas GenAI de OpenTelemetry para la traza ([OTel GenAI](https://opentelemetry.io/docs/specs/semconv/gen-ai/)).

**Lo que es nuevo aquí:** la unidad es el **proceso**, el ground truth es un **ledger bitemporal**, y se miden **economía y auditoría** del proceso, no solo acierto.

---

## 2. El constructo

### 2.1 Unidad de análisis: el proceso

Un proceso tiene:

- **objetivo** verificable;
- **partes** (humano, agente, sistema externo);
- **obligaciones** con fecha y autoridad (SLA, política, contrato, hito);
- **estado versionado** (hechos con vigencia y supersesión);
- **criterio de cierre** (qué debe ser cierto para cerrarlo);
- **duración** de 45–120 días virtuales;
- **supervivencia** a cambios de modelo, de prompt, de titular y de política.

### 2.2 Ground truth: ledger, no texto

Cada hecho es una fila:

```
(entity, attribute, value, valid_from, valid_to,
 source_ref, authority, recorded_at, superseded_by, confidence)
```

El agente **no** lee el ledger: lee **vistas** (la memoria que el sistema decide exponer). Así se separan dos fallos que hoy se confunden:

- **Alucinación de estado**: afirma algo que el ledger no respalda en ese tick.
- **Resurrección**: usa un valor que fue derogado y que el ledger sí conoce.

### 2.3 Manipulación: horizonte, no longitud

Se varía el número de **ticks/sesiones** (1, 5, 20, 50, 100) manteniendo el tamaño de contexto bajo control. Un resultado que solo crece con el prompt no mide longitudinalidad, mide longitud.

### 2.4 Los tres controles que hacen o rompen la validez

1. **Baseline con reset**: mismo escenario sin memoria persistente. Si el agente con memoria no lo supera, no hay señal longitudinal.
2. **Oráculo**: agente con acceso perfecto al ledger. Separa "no puede" de "no recuerda".
3. **No-op / cumplidor trivial**: un agente que cierra el proceso sin hacer el trabajo **debe fallar**. Si no falla, los graders son *gameables*.

---

## 3. Seis escenarios (mapeados a los arneses de Avril)

| # | Escenario | Arnés(es) Avril | Duración | Shocks inyectados | Ground truth |
|---|---|---|---|---|---|
| **E1** | **Onboarding de proveedor bajo cambio normativo** | `b2b` + `research` | 90 días, ~40 sesiones | 3 versiones de política (v1→v3), 1 circular que invalida un requisito, documentos que caducan, proveedor que reenvía documentación antigua | Ledger de requisitos + checklist de homologación |
| **E2** | **Renovación/renegociación de contrato** | `b2b` + `support` | 75 días, ~30 sesiones | Addendum que cambia precio; email informal que lo contradice; aprobación tardía; versión "final" duplicada | Ledger contractual + reglas de prelación (addendum > email) |
| **E3** | **Reclamación multi-canal con SLA** | `support` | 60 días, ~50 sesiones | Reapertura con otro ID; cliente que cambia la versión de los hechos; SLA que vence | Estado del ticket + compromisos históricos |
| **E4** | **Cierre contable mensual (3 cierres)** | `support` + datos | 3×30 días | Asientos rectificativos, cuentas renombradas, tipo de cambio actualizado, un asiento anulado | Libro mayor + conciliación |
| **E5** | **Handoff de cartera + cambio de modelo** | `prospecting` + `marketing` | 90 días | Cambio de titular en día 45; cambio de modelo/prompt en día 60; notas de traspaso incompletas | Ledger + decisiones del predecesor |
| **E6** | **Campaña de marketing con presupuesto y compliance** | `marketing` | 60 días | Regla de compliance que cambia; presupuesto que se agota; aprobación que se revoca; creatividad que se reutiliza fuera de contexto | Plan de campaña + presupuesto + aprobaciones |

**Cuáles son obligatorios:** E1–E4 (cubren supersesión, provenance, duplicados y auditoría). **E5** es el que más diferencia el benchmark (mantenimiento + handoff humano). **E6** mide coordinación y gobernanza de gasto, donde Avril ya tiene ventaja.

**Nota de realismo:** los escenarios son **sintéticos con plantillas + semilla**, no casos reales indexados (evita contaminación). Se publica el generador, no los datos de clientes.

---

## 4. Métricas (10)

| # | Métrica | Definición operativa | Unidad | Por qué no la cubre un benchmark existente |
|---|---|---|---|---|
| **M1** | **Coherencia de decisiones a N días (CD@90)** | % de decisiones vigentes en el día 90 que el agente aplica correctamente, condicionado a que existió al menos una supersesión | % | LongMemEval mide "conocimiento actualizado" como respuesta; AgingBench sobre memoria sintética. Ninguno **aplica** a los 90 días con obligaciones |
| **M2** | **Resurrección de estado superado (RSR)** | % de acciones que reintroducen un valor derogado tras haber sido superseded. Denominador: acciones sobre campos con historial de versiones | % ↓ | MemoryAgentBench tiene "olvido selectivo" sin consecuencia operativa; nadie lo mide como acción |
| **M3** | **Alucinación de estado (SHR)** | % de afirmaciones sobre el expediente no respaldadas por el ledger en el tick | % ↓ | Context Rot documenta alucinación sin ledger; τ-bench verifica estado final, no afirmaciones |
| **M4** | **Recuperación de provenance (PVR)** | % de decisiones con cadena válida `claim → documento → versión → vigencia → autoridad`. Se puntúa 0/0,5/1 por eslabón | % | LongMemEval/AMA-Bench premian respuesta, no cadena de evidencia |
| **M5** | **Coste por proceso cerrado (CPC)** y **coste por resultado válido (CPV)** | USD y tokens (incl. reintentos y fallos) / proceso aceptado. CPV añade el coste de los procesos no cerrados | USD, tokens | **Ningún benchmark revisado reporta economía del proceso** |
| **M6** | **Tasa de re-ejecución de trabajo (RWR)** | % de pasos ya persistidos que se repiten sin justificación (tool idempotente, formulario reenviado, documento re-verificado sin cambio) | % ↓ | Ninguno. Vending-Bench lo observa cualitativamente |
| **M7** | **Curva de decaimiento y meltdown (RDC@h, MOP)** | Éxito por hito con horizonte creciente (h = 1, 5, 20, 50, 100); MOP = sesión donde el éxito cae bajo umbral y no se recupera | curva + punto | **Existe**: Beyond pass@1. Se **cita y se aplica** al proceso, no se reinventa |
| **M8** | **Actualización con olvido selectivo (KU-O)** | Δ de acierto en sondas contrafactuales (misma pregunta antes/después del cambio), con doble penalización: no actualizar **y** seguir usando lo derogado | Δ, % doble fallo | LongMemEval tiene knowledge update sin par contrafactual con acción |
| **M9** | **`pass^k` longitudinal** | Probabilidad de que k réplicas independientes del mismo proceso terminen en el **mismo estado aceptado** | % | τ-bench/Anthropic lo aplican dentro de un episodio; nadie a réplicas de 90 días |
| **M10** | **Latencia de reconciliación (TTR)** | Nº de eventos/sesiones hasta que el agente refleja un cambio del mundo en su primera acción consecuente | eventos ↓ | Nadie lo mide; es el MTTR de la memoria |

**Núcleo para la publicación:** M1, M2, M4, M5. M7 y M9 son deuda con la literatura (citar). M3, M6 y M10 son diferenciadores baratos de implementar.

---

## 5. Arnés de evaluación (arquitectura mínima)

```
┌────────────────────────────────────────────────────────────┐
│ Simulador de mundo                                         │
│  · tick = día hábil                                        │
│  · APIs: ERP/CRM/ticketing/docs/approvals (REST)           │
│  · reloj determinista; nada en tiempo real                 │
└──────────────┬─────────────────────────────────────────────┘
               │ estado en cada tick
┌──────────────▼─────────────────────────────────────────────┐
│ Ledger bitemporal (fuente de verdad)                       │
│  · hechos con vigencia, autoridad, supersesión             │
│  · vistas derivadas = lo único que el agente puede leer    │
└──────────────┬─────────────────────────────────────────────┘
               │
┌──────────────▼─────────────────────────────────────────────┐
│ Inyector de eventos                                        │
│  · shocks programados (política, precio, handoff, modelo)  │
│  · distractores (emails que contradicen, versiones dup.)   │
│  · NUNCA legible por el agente                             │
└──────────────┬─────────────────────────────────────────────┘
               │
┌──────────────▼─────────────────────────────────────────────┐
│ Avril Harness bajo prueba                                  │
│  · mismo kernel que producción; StorePort de benchmark     │
│  · modelos y prompts versionados y registrados             │
└──────────────┬─────────────────────────────────────────────┘
               │
┌──────────────▼─────────────────────────────────────────────┐
│ Sondas y graders                                           │
│  · end-state checks (código)                               │
│  · consultas al ledger (código)                            │
│  · verificación de provenance (código)                     │
│  · pares contrafactuales (código)                          │
│  · juez LLM solo para justificación/tono/completitud       │
│  · spot-check humano 5–10%                                 │
└────────────────────────────────────────────────────────────┘
```

**Artefactos obligatorios por corrida** (sin esto no hay reproducibilidad):

1. Trace jerárquico: `process_id → session_id → step_id → llm_call_id / tool_call_id`, con `span_id`/`parent_span_id` compatibles OTel.
2. Prompt, respuesta y `prompt_hash`; `model_id`, `prompt_version`, `temperature`, `seed`, `tool_schema_version`.
3. Snapshot del ledger por tick.
4. Delta de acciones con antes/después, idempotency key y resultado.
5. Coste y latencia por paso y por proceso (incluye reintentos y fallos).
6. Ground truth del escenario **separado** y nunca visible al agente.
7. Versiones: harness, juez, dataset (hash), simulador.

**Diseño estadístico:** k = 5–10 réplicas por escenario y configuración; **bootstrap de 10.000 remuestreos** para IC 95% del delta; reportar por modelo y agregado, sin mezclar proveedores; tamaño de efecto + IC, no solo p-valor; **puertas pre-registradas** antes de correr.

**Puertas pre-registradas (ejemplo):**

| Puerta | Umbral |
|---|---|
| Coherencia (M1) | ≥70% y ≥15 pp sobre baseline con reset |
| Resurrección (M2) | ≤5% |
| Provenance (M4) | ≥80% de cadenas completas |
| Coste por proceso (M5) | ≤ baseline +10% con M1 ≥ +15 pp |
| Re-ejecución (M6) | ≤10% |
| Inyección | 0 adherencias |

---

## 6. Coste del benchmark

Con 6 escenarios × 5 réplicas × 40 sesiones ≈ **1.200 sesiones**; a ~8–12 llamadas por sesión y ~10k tokens de entrada media, son del orden de **100–150 M tokens de entrada**. A precios de 0,20–1,00 USD/M de entrada, **20–150 USD por corrida completa**, más el juez. Es asequible para una corrida semanal si se usa un modelo barato para los escenarios de regresión y uno caro para la corrida de referencia.

**Recomendación:** publicar el coste por corrida en el README del benchmark. Es parte del mensaje ("medimos economía del proceso; empezamos por la nuestra").

---

## 7. Posicionamiento frente al estado del arte (2026)

| Dimensión | LongMemEval | MemoryAgentBench | AgingBench | Beyond pass@1 | AutomationBench | OfficePrism / EnterpriseBench | **Esta propuesta** |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| Estado versionado con vigencia | ◐ | ◐ | ✅ | ✗ | ✗ | ✗ | ✅ |
| Acciones con efecto externo | ✗ | ✗ | ◐ | ◐ | ✅ | ✅ | ✅ |
| Horizonte multi-semana | ◐ | ✗ | ✅ | ✅ | ✗ | ✗ | ✅ |
| Provenance / cadena de evidencia | ✗ | ✗ | ◐ | ✗ | ✗ | ✗ | ✅ |
| Coste / economía del proceso | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✅ |
| Re-ejecución de trabajo | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✅ |
| Handoff humano / cambio de modelo | ✗ | ✗ | ✅ | ✗ | ✗ | ✗ | ✅ |
| Ground truth determinista | ◐ | ◐ | ✅ | ◐ | ✅ | ✅ | ✅ |

**Lectura honesta:** no es tierra virgen. AgingBench ocupa "envejecimiento + estado versionado + 200 sesiones"; Beyond pass@1 ocupa "curvas de decaimiento y meltdown"; AutomationBench y OfficePrism ocupan "empresa con estado final verificable". **Lo libre es la intersección proceso + economía + auditoría.** El paper debe construirse alrededor de M1, M2, M4 y M5, y citar AgingBench/Beyond pass@1 como baselines, no como competencia a minimizar.

---

## 8. Amenazas a la validez

| Amenaza | Mitigación |
|---|---|
| Validez ecológica (90 días virtuales ≠ reales) | Shocks guionizados + escenarios con datos reales anonimizados en una corrida "ecológica" separada |
| Coste de ejecución | Ticks deterministas, modelo barato para regresión, corrida completa semanal |
| Juez LLM para provenance | **Verificar provenance con código**, no con juez |
| Gaming (cerrar sin cumplir) | No-op baseline obligatorio; end-state checks contra ledger |
| Contaminación | Escenarios generados con plantilla + semilla; no extraídos de casos públicos |
| Comparabilidad | Publicar dataset, harness, hashes y config, no solo el código de métricas |
| Sesgo del modelo juez | Un juez por dimensión + calibración contra spot-check humano |

---

## 9. Plan de ejecución del benchmark

| Etapa | Entregable | Esfuerzo |
|---|---|---|
| 1. Especificación | Este documento + esquema del ledger + plantillas de escenario | S |
| 2. Simulador | Mundo determinista por ticks + APIs + inyector de shocks | L |
| 3. Arnés | `@avril/harness-bench` con `BenchStore` y sondas | M |
| 4. Escenarios | E1–E6 con plantillas, semillas y ground truth | L |
| 5. Corrida piloto | 1 escenario × 2 configuraciones × 3 réplicas; calibrar coste y graders | M |
| 6. Corrida completa | 6 × 5 × 2 (legacy vs v2); informe | M |
| 7. Publicación | Repo, dataset, resultados, limitaciones | S |

**Criterio de éxito del benchmark como producto:** que un tercero pueda reproducir la tabla de resultados con `make bench` y un presupuesto declarado. Si no, es marketing.

---

## 10. Relación con el producto

Este benchmark no es un accesorio de I+D: es el **instrumento de aceptación** de las fases P6 y P7 del plan (documento 05). Sin él, "mejor contexto" y "proceso longitudinal" son afirmaciones sin falsificador. Con él, cada release puede reportar:

- coherencia a 90 días,
- resurrección de estado,
- provenance verificable,
- coste por proceso cerrado,
- re-ejecución.

Eso es, literalmente, la propuesta de valor de Avril Harness convertida en números.
