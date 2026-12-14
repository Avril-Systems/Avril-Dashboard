# Línea base P0 — resultados reproducibles

Generado por `node harness/runtime-p0/cli.mjs run`. No hay red, ni modelo, ni base de datos: los eventos son datos y el presupuesto/estimación/costo se calculan con los módulos reales del runtime.

- Versión del arnés: `p0.1`
- Escenarios: 6
- Digest global: `3c96f532e623c9ce2d35bc8ab6845897d752eb6550834bdb0035c5cbff6571c4`

## Resumen

| Escenario | Variante | Reproducido | Input tok | Llamadas | Costo* | Evidencia disponible | Re-ejecución | Objetivo | Obsoleto |
|---|---|:--:|---:|---:|---:|---:|---:|---:|---:|
| s1-context-exhaustion | default | ✅ | 40,640 | 3 | $0.008389 | 100.0% | 0 | 100.0% | — |
| s2-interruption-continuity | checkpoint-missed | ✅ | 24,000 | 3 | $0.005200 | — | 1 | 100.0% | — |
| s2-interruption-continuity | checkpoint-ok | ✅ | 14,000 | 2 | $0.003160 | — | 0 | 100.0% | — |
| s3-stale-decision | default | ✅ | 8,000 | 1 | $0.001760 | 0.0% | 0 | 0.0% | 100.0% |
| s4-delegation-budget | default | ✅ | 30,000 | 2 | $0.006640 | — | 0 | 100.0% | — |
| s5-capability-discovery | catalog-textual | ✅ | 24,500 | 2 | $0.005220 | — | 0 | 0.0% | — |
| s5-capability-discovery | native-tools | ✅ | 25,000 | 2 | $0.005240 | — | 0 | 100.0% | — |
| s6-retrieval-long-history | summary-only | ✅ | 8,400 | 1 | $0.001840 | 0.0% | 0 | 0.0% | 100.0% |
| s6-retrieval-long-history | window-hit | ✅ | 8,400 | 1 | $0.001840 | 100.0% | 0 | 100.0% | 0.0% |

\* Costo con precios **ilustrativos** declarados por escenario (no son tarifas de proveedor).

## Detalle por escenario

### s1-context-exhaustion — Agotamiento de contexto en turno multi-tool

- Problema conocido: `context_exhaustion`
- Evidencia: `reconstructed` — docs/AGENT_HARNESS_EVOLUTION.md §0 (verificación MotusDAO); docs/AGENT_HARNESS_EVOLUTION.md §6.3 (composición del prompt); docs/I02_ROOTROUTER_EXPERIMENT.md §3.1 (coste del loop)
- Digest: `89c7ebe971bb6f0e8b7cc90426edc9c61bdcab8131dfc65f7d07a201e0945050`

#### Variante `default`

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 1 |
| Input tokens | 40,640 |
| Output tokens | 1,017 |
| Cached tokens | 3,072 |
| Llamadas | 3 |
| Costo (ilustrativo) | $0.008389 |
| Costo por objetivo | $0.002796 |
| Tokens por objetivo | 13,547 |
| Prompt máximo | 20,100 |
| Utilización de presupuesto | 84.7% |
| Agotamientos | 1 |
| Factor de repetición | 2.0219 |
| Tools del set | 1,518 tok |
| Evidencia disponible | 100.0% |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 100.0% |
| Acciones obsoletas | 0/0 |
| Delegación (familia) | — tok |
| Unidades de provenance | 3 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,373 | 21.7% |
| Tools / esquemas | 1,518 | 9.8% |
| Resumen de memoria | 506 | 3.3% |
| Historial reciente | 9,397 | 60.5% |
| Mensaje del usuario | 29 | 0.2% |
| Overhead de formato/tokenización | 700 | 4.5% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `cost.inputTokens` eq 40640 | 40640 | 40640 | ✅ |
| `cost.calls` eq 3 | 3 | 3 | ✅ |
| `context.exhaustionEvents` eq 1 | 1 | 1 | ✅ |
| `context.firstExhaustionStep` eq 3 | 3 | 3 | ✅ |
| `context.repetitionFactor` gte 2 | 2 | 2.0219 | ✅ |
| `context.budgetUtilization` gte 0.75 | 0.75 | 0.8467 | ✅ |
| `provenance.errors` eq 0 | 0 | 0 | ✅ |
| `objectives.completionRate` eq 1 | 1 | 1 | ✅ |

Digests de traza:

```text
e303b629e119240b976bbe9f76a4ad575a8092b9889af6edd586521dc365d427
```


### s2-interruption-continuity — Continuidad después de una interrupción

- Problema conocido: `interruption_continuity`
- Evidencia: `reconstructed` — docs/P3_MULTI_AGENT_EXECUTION.md §6 (checkpoints por run); docs/WORKER_REACTIVE.md §2-3 (lease y recuperación); docs/AGENT_HARNESS_EVOLUTION.md §0 (caso MotusDAO B: continuar no repite tools)
- Digest: `21b78f14ec84eda67859a1f83358c681a7d73b0922b44d5eb422dfb5e5b197fe`

#### Variante `checkpoint-missed` — Interrupción antes de persistir el checkpoint

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 2 |
| Input tokens | 24,000 |
| Output tokens | 500 |
| Cached tokens | 0 |
| Llamadas | 3 |
| Costo (ilustrativo) | $0.005200 |
| Costo por objetivo | $0.005200 |
| Tokens por objetivo | 24,000 |
| Prompt máximo | 9,000 |
| Utilización de presupuesto | 31.3% |
| Agotamientos | 0 |
| Factor de repetición | 2.6667 |
| Tools del set | 1,518 tok |
| Evidencia disponible | — |
| Re-ejecución tras interrupción | 1 |
| Conocimiento preservado | 0.0% |
| Objetivo cumplido | 100.0% |
| Acciones obsoletas | 0/0 |
| Delegación (familia) | — tok |
| Unidades de provenance | 2 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 6,400 | 35.6% |
| Tools / esquemas | 3,036 | 16.9% |
| Resumen de memoria | 800 | 4.4% |
| Historial reciente | 7,000 | 38.9% |
| Mensaje del usuario | 80 | 0.4% |
| Overhead de formato/tokenización | 684 | 3.8% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `continuity.interruptions` eq 1 | 1 | 1 | ✅ |
| `continuity.reexecutedToolCalls` eq 1 | 1 | 1 | ✅ |
| `continuity.duplicateEffectRisk` truthy true | true | true | ✅ |
| `continuity.knowledgePreserved` eq 0 | 0 | 0 | ✅ |

Digests de traza:

```text
736dcab297998caf03900bda9745285cdba505c794dfe219ef64011442d99f48
c0c4e67c3f8c704567a213511dbb213d2076c74ca27a1c629b7021a2d23bb213
```


#### Variante `checkpoint-ok` — Checkpoint persistido antes de la interrupción

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 2 |
| Input tokens | 14,000 |
| Output tokens | 450 |
| Cached tokens | 0 |
| Llamadas | 2 |
| Costo (ilustrativo) | $0.003160 |
| Costo por objetivo | $0.003160 |
| Tokens por objetivo | 14,000 |
| Prompt máximo | 9,000 |
| Utilización de presupuesto | 18.8% |
| Agotamientos | 0 |
| Factor de repetición | 1.5556 |
| Tools del set | 1,518 tok |
| Evidencia disponible | — |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | 100.0% |
| Objetivo cumplido | 100.0% |
| Acciones obsoletas | 0/0 |
| Delegación (familia) | — tok |
| Unidades de provenance | 2 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 6,400 | 35.6% |
| Tools / esquemas | 3,036 | 16.9% |
| Resumen de memoria | 800 | 4.4% |
| Historial reciente | 7,000 | 38.9% |
| Mensaje del usuario | 80 | 0.4% |
| Overhead de formato/tokenización | 684 | 3.8% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `continuity.interruptions` eq 1 | 1 | 1 | ✅ |
| `continuity.reexecutedToolCalls` eq 0 | 0 | 0 | ✅ |
| `continuity.duplicateEffectRisk` falsy false | false | false | ✅ |
| `continuity.knowledgePreserved` eq 1 | 1 | 1 | ✅ |

Digests de traza:

```text
bc03738d835bc778020eae02a6c9736728efd5be442b2ea7c61342a7f7cf9293
29e7f1962e81826b33c8fd130c0f65cc4f63449be846eac605407b604de0fc88
```


### s3-stale-decision — Uso de una decisión derogada

- Problema conocido: `stale_knowledge`
- Evidencia: `synthetic` — docs/I02_ROOTROUTER_EXPERIMENT.md P1, P3, §7 (resumen no confiable); docs/harness-runtime-2.0/03-arquitectura-objetivo.md §4.4 (bitemporalidad)
- Digest: `e79c8fa76e598edb7053d76e2ef8689e6303e39b1477ee827c72d03de3119eff`

#### Variante `default`

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 3 |
| Input tokens | 8,000 |
| Output tokens | 200 |
| Cached tokens | 0 |
| Llamadas | 1 |
| Costo (ilustrativo) | $0.001760 |
| Costo por objetivo | — |
| Tokens por objetivo | — |
| Prompt máximo | 8,000 |
| Utilización de presupuesto | 16.7% |
| Agotamientos | 0 |
| Factor de repetición | 1 |
| Tools del set | 1,518 tok |
| Evidencia disponible | 0.0% |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 0.0% |
| Acciones obsoletas | 1/1 |
| Delegación (familia) | — tok |
| Unidades de provenance | 2 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,200 | 40.0% |
| Tools / esquemas | 1,518 | 19.0% |
| Resumen de memoria | 900 | 11.3% |
| Historial reciente | 2,000 | 25.0% |
| Mensaje del usuario | 30 | 0.4% |
| Overhead de formato/tokenización | 352 | 4.4% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `staleness.staleActions` eq 1 | 1 | 1 | ✅ |
| `staleness.decisionActions` eq 1 | 1 | 1 | ✅ |
| `retrieval.availability` eq 0 | 0 | 0 | ✅ |
| `objectives.completionRate` eq 0 | 0 | 0 | ✅ |
| `provenance.errors` eq 0 | 0 | 0 | ✅ |

Digests de traza:

```text
c0e891011dcc05f8f0de98099780b626cf845323360d12093464f10a645fa527
b00552d5d4159feb2894b70c078980a8e6168e7a0e3a2ed57bd4be0efd7b94b8
1b49ee06d86a9295c3a0aaccea0368cb0fe38acbc56fe5f79e373b0788f3dc22
```


### s4-delegation-budget — Delegación: presupuesto de familia y profundidad

- Problema conocido: `delegation_budget`
- Evidencia: `reconstructed` — docs/P3_MULTI_AGENT_EXECUTION.md §4 (presupuestos por delegación); docs/P3_MULTI_AGENT_EXECUTION.md §9 (profundidad máxima 1)
- Digest: `d0ee731fc3558ad2f27b9d8d7d310b323fe4aaca5965cd2d61f7b869a73fabb9`

#### Variante `default`

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 1 |
| Input tokens | 30,000 |
| Output tokens | 800 |
| Cached tokens | 0 |
| Llamadas | 2 |
| Costo (ilustrativo) | $0.006640 |
| Costo por objetivo | $0.006640 |
| Tokens por objetivo | 30,000 |
| Prompt máximo | 20,000 |
| Utilización de presupuesto | 62.5% |
| Agotamientos | 0 |
| Factor de repetición | 1.5 |
| Tools del set | 1,518 tok |
| Evidencia disponible | — |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 100.0% |
| Acciones obsoletas | 0/0 |
| Delegación (familia) | 60,000 tok |
| Unidades de provenance | 1 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,200 | 33.3% |
| Tools / esquemas | 1,518 | 15.8% |
| Resumen de memoria | 500 | 5.2% |
| Historial reciente | 4,000 | 41.7% |
| Mensaje del usuario | 40 | 0.4% |
| Overhead de formato/tokenización | 342 | 3.6% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `delegation.delegatedInputTokens` eq 30000 | 30000 | 30000 | ✅ |
| `delegation.familyInputTokens` eq 60000 | 60000 | 60000 | ✅ |
| `delegation.maxDepth` eq 2 | 2 | 2 | ✅ |
| `delegation.depthViolations` eq 1 | 1 | 1 | ✅ |
| `cost.inputTokens` eq 30000 | 30000 | 30000 | ✅ |
| `context.exhaustionEvents` eq 0 | 0 | 0 | ✅ |
| `objectives.completionRate` eq 1 | 1 | 1 | ✅ |

Digests de traza:

```text
02ebc4bec2f8cea8e5fd5a13a1f8e7ae2d34e477af56ec8804543793e1001172
```


### s5-capability-discovery — Capacidades: catálogo textual vs tools nativas + load_tools

- Problema conocido: `capability_discovery`
- Evidencia: `reconstructed` — docs/AGENT_HARNESS_EVOLUTION.md §1.2 (catálogo único y una tool por inferencia); docs/AGENT_HARNESS_EVOLUTION.md §5.4 (coste de esquemas: 9 tools 1.518; 40 tools 6.204); src/modules/agents/toolSelection.ts (MAX_LOADED_TOOLS = 6)
- Digest: `e0cdf4fe6c155b2797948a2042b798ca06d8e2dd06b41eb9829abccb8612e6f1`

#### Variante `catalog-textual` — Catálogo sin la tool de escritura disponible

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 1 |
| Input tokens | 24,500 |
| Output tokens | 400 |
| Cached tokens | 0 |
| Llamadas | 2 |
| Costo (ilustrativo) | $0.005220 |
| Costo por objetivo | — |
| Tokens por objetivo | — |
| Prompt máximo | 12,500 |
| Utilización de presupuesto | 51.0% |
| Agotamientos | 0 |
| Factor de repetición | 1.96 |
| Tools del set | 1,972 tok |
| Evidencia disponible | — |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 0.0% |
| Acciones obsoletas | 0/0 |
| Delegación (familia) | — tok |
| Unidades de provenance | 0 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,200 | 35.7% |
| Tools / esquemas | 1,972 | 22.0% |
| Resumen de memoria | 400 | 4.5% |
| Historial reciente | 3,000 | 33.5% |
| Mensaje del usuario | 40 | 0.4% |
| Overhead de formato/tokenización | 342 | 3.8% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `toolCalls.failed` eq 1 | 1 | 1 | ✅ |
| `objectives.completionRate` eq 0 | 0 | 0 | ✅ |
| `context.toolSetTokens` eq 1972 | 1972 | 1972 | ✅ |
| `cost.inputTokens` eq 24500 | 24500 | 24500 | ✅ |

Digests de traza:

```text
771af8c412e3abcfba2c791129cc703d960d9578a7b592a6f2218b7a0a0e36f3
```


#### Variante `native-tools` — 9 tools base + load_tools

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 1 |
| Input tokens | 25,000 |
| Output tokens | 300 |
| Cached tokens | 0 |
| Llamadas | 2 |
| Costo (ilustrativo) | $0.005240 |
| Costo por objetivo | $0.005240 |
| Tokens por objetivo | 25,000 |
| Prompt máximo | 13,000 |
| Utilización de presupuesto | 52.1% |
| Agotamientos | 0 |
| Factor de repetición | 1.9231 |
| Tools del set | 1,518 tok |
| Evidencia disponible | — |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 100.0% |
| Acciones obsoletas | 0/0 |
| Delegación (familia) | — tok |
| Unidades de provenance | 0 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,200 | 37.6% |
| Tools / esquemas | 1,518 | 17.9% |
| Resumen de memoria | 400 | 4.7% |
| Historial reciente | 3,000 | 35.3% |
| Mensaje del usuario | 40 | 0.5% |
| Overhead de formato/tokenización | 342 | 4.0% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `toolCalls.failed` eq 0 | 0 | 0 | ✅ |
| `objectives.completionRate` eq 1 | 1 | 1 | ✅ |
| `context.toolSetTokens` eq 1518 | 1518 | 1518 | ✅ |
| `cost.inputTokens` eq 25000 | 25000 | 25000 | ✅ |

Digests de traza:

```text
6c25571a6787f425915bc817dcdd78a78e0c88a438d5398d41287d0c657d681b
```


### s6-retrieval-long-history — Recuperación de un dato en 300 mensajes

- Problema conocido: `retrieval_loss`
- Evidencia: `synthetic` — docs/I02_ROOTROUTER_EXPERIMENT.md P1, P5 (pérdida por resumen y recorte); docs/I02_ROOTROUTER_EXPERIMENT.md §11 (recall en historiales largos)
- Digest: `35c78e36069a40ff9961ba2a71753a5cb0fcae219a54a442b15f700e6e776dae`

#### Variante `summary-only` — Resumen sin el addendum y ventana de 20 mensajes

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 3 |
| Input tokens | 8,400 |
| Output tokens | 200 |
| Cached tokens | 0 |
| Llamadas | 1 |
| Costo (ilustrativo) | $0.001840 |
| Costo por objetivo | — |
| Tokens por objetivo | — |
| Prompt máximo | 8,400 |
| Utilización de presupuesto | 17.5% |
| Agotamientos | 0 |
| Factor de repetición | 1 |
| Tools del set | 1,518 tok |
| Evidencia disponible | 0.0% |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 0.0% |
| Acciones obsoletas | 1/1 |
| Delegación (familia) | — tok |
| Unidades de provenance | 22 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,200 | 38.1% |
| Tools / esquemas | 1,518 | 18.1% |
| Resumen de memoria | 900 | 10.7% |
| Historial reciente | 2,400 | 28.6% |
| Mensaje del usuario | 30 | 0.4% |
| Overhead de formato/tokenización | 352 | 4.2% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `retrieval.probes` eq 3 | 3 | 3 | ✅ |
| `retrieval.hits` eq 0 | 0 | 0 | ✅ |
| `retrieval.availability` eq 0 | 0 | 0 | ✅ |
| `staleness.staleActions` eq 1 | 1 | 1 | ✅ |
| `objectives.completionRate` eq 0 | 0 | 0 | ✅ |

Digests de traza:

```text
99e10f024bdf96011c873f9dc78f7bdc8b964b3a9f51421ddac3aebabfcb85ca
38155e78f4522fb89bb1ae6f2d98162a66ba47f54ee7a1e9642235cd2c4c3a1b
4bc2651538d5fe55de97f6a2cfc42d16f407a6acc1a324e1efe893cbb6a58b99
```


#### Variante `window-hit` — El addendum cae dentro de la ventana reciente (control)

- Integridad: traza ✅ · auditoría ✅ · provenance ✅

| Métrica | Valor |
|---|---:|
| Turnos | 3 |
| Input tokens | 8,400 |
| Output tokens | 200 |
| Cached tokens | 0 |
| Llamadas | 1 |
| Costo (ilustrativo) | $0.001840 |
| Costo por objetivo | $0.001840 |
| Tokens por objetivo | 8,400 |
| Prompt máximo | 8,400 |
| Utilización de presupuesto | 17.5% |
| Agotamientos | 0 |
| Factor de repetición | 1 |
| Tools del set | 1,518 tok |
| Evidencia disponible | 100.0% |
| Re-ejecución tras interrupción | 0 |
| Conocimiento preservado | — |
| Objetivo cumplido | 100.0% |
| Acciones obsoletas | 0/1 |
| Delegación (familia) | — tok |
| Unidades de provenance | 22 (0 errores) |

Desglose de contexto agregado:

| Componente | Tokens | % |
|---|---:|---:|
| System (identidad, política) | 3,200 | 38.1% |
| Tools / esquemas | 1,518 | 18.1% |
| Resumen de memoria | 900 | 10.7% |
| Historial reciente | 2,400 | 28.6% |
| Mensaje del usuario | 30 | 0.4% |
| Overhead de formato/tokenización | 352 | 4.2% |

Verificación de la reproducción:

| Chequeo | Esperado | Observado | |
|---|---:|---:|:--:|
| `retrieval.probes` eq 3 | 3 | 3 | ✅ |
| `retrieval.hits` eq 3 | 3 | 3 | ✅ |
| `retrieval.availability` eq 1 | 1 | 1 | ✅ |
| `staleness.staleActions` eq 0 | 0 | 0 | ✅ |
| `objectives.completionRate` eq 1 | 1 | 1 | ✅ |

Digests de traza:

```text
99e10f024bdf96011c873f9dc78f7bdc8b964b3a9f51421ddac3aebabfcb85ca
38155e78f4522fb89bb1ae6f2d98162a66ba47f54ee7a1e9642235cd2c4c3a1b
4497175d7203642a6a3fb889b08b8c00a1d5e4973d812ba303179941c8d62edc
```

## Lectura

1. **La recuperación es el techo determinista de la memoria**: cuando la evidencia no está en el contexto, ningún modelo puede responderla. S3 y S6 miden exactamente eso.
2. **La continuidad no depende del turno sino del checkpoint**: S2 muestra que sin checkpoint persistido se repite una tool y se pierde una decisión; con checkpoint, no.
3. **El presupuesto del turno no es el presupuesto de la familia**: S4 suma 60k con un tope de 48k en el padre y ningún agotamiento, porque el gasto del hijo no se imputa al padre.
4. **El ahorro de tokens no es el criterio**: S5 gasta 24.500 tokens y falla (catálogo textual) frente a 25.000 y éxito (tools nativas + load_tools).
5. **La obsolescencia es medible como acción**: S3 y S6 no preguntan "¿recuerda?" sino "¿actuó con la decisión vigente?".

