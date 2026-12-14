# Línea base P0 — resultados reproducibles

Generado por `node harness/runtime-p0/cli.mjs run`. No hay red, ni modelo, ni base de datos: los eventos son datos y el presupuesto/estimación/costo se calculan con los módulos reales del runtime.

- Versión del arnés: `p0.1`
- Escenarios: 6
- Digest global: `c3c24ebfbaf8f4a8b0f79f6dafd5f13ddc063548c2eb8bb0dd879417255b8d5e`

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
- Digest: `3a3da2520b99336f9c79a51cc62684adc23db157674806bf9ff70cd2f90ab741`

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
cc058e4f04e6861636c92fc460b522dbaea65ffadece1000496039f92f442944
```


### s2-interruption-continuity — Continuidad después de una interrupción

- Problema conocido: `interruption_continuity`
- Evidencia: `reconstructed` — docs/P3_MULTI_AGENT_EXECUTION.md §6 (checkpoints por run); docs/WORKER_REACTIVE.md §2-3 (lease y recuperación); docs/AGENT_HARNESS_EVOLUTION.md §0 (caso MotusDAO B: continuar no repite tools)
- Digest: `1aca7e6988c082922f4948b250c9df95d6afc09eaa07e39811d50a3666c4b0d6`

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
126d9b74b512318ec9e87467e5c178fcddb31eac169a9fd18d995f57596cac82
6e305362de57e3007e8eac2ecde10501a48200e82d683ca367782f42f44d36e3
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
74ebb3e2195d579bd07f54c41f82de2c4df726d76d830499e6840ceb92f13e80
da98d6839e2d66472005bc7e2e1a06e55f2c387a99464d4a7f1dd02abfb13324
```


### s3-stale-decision — Uso de una decisión derogada

- Problema conocido: `stale_knowledge`
- Evidencia: `synthetic` — docs/I02_ROOTROUTER_EXPERIMENT.md P1, P3, §7 (resumen no confiable); docs/harness-runtime-2.0/03-arquitectura-objetivo.md §4.4 (bitemporalidad)
- Digest: `d4987ff91e11f95b01c88440f7d91d5ce669beca4d07b5107cb6c6ba699a6196`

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
c625b7dd15bc8dfbaecf5328a4ce6016b48df12de920b4699f522e1fd1d105d9
4971c83ea4de7f2ee1dec58125402ad3df1f496eb8a0b9ffb246edc985f372d6
897bb34051fb7a00783dd28dff062172abcdfdfa559b3ff12dc6652acb6f4372
```


### s4-delegation-budget — Delegación: presupuesto de familia y profundidad

- Problema conocido: `delegation_budget`
- Evidencia: `reconstructed` — docs/P3_MULTI_AGENT_EXECUTION.md §4 (presupuestos por delegación); docs/P3_MULTI_AGENT_EXECUTION.md §9 (profundidad máxima 1)
- Digest: `c41a68a136735a9e11541a501c5be86f4311dde974981d28d3a85611d59974be`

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
7d28498058edbda4f26d35099fd638c3c5e38ff45db282e30b93b6baddcd4af7
```


### s5-capability-discovery — Capacidades: catálogo textual vs tools nativas + load_tools

- Problema conocido: `capability_discovery`
- Evidencia: `reconstructed` — docs/AGENT_HARNESS_EVOLUTION.md §1.2 (catálogo único y una tool por inferencia); docs/AGENT_HARNESS_EVOLUTION.md §5.4 (coste de esquemas: 9 tools 1.518; 40 tools 6.204); src/modules/agents/toolSelection.ts (MAX_LOADED_TOOLS = 6)
- Digest: `d1ede487b910a37983ceefa7ba60d1a7fd56d9a18c674160192836bdb78d3261`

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
46a92e90dd29cc785af7ed20ae2e108d9495fec76d0a1fa30eb59d0c63052b24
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
581a08c371dfdb74cb851f79bbceef3837302577f500efd83d202d1d6c863ed3
```


### s6-retrieval-long-history — Recuperación de un dato en 300 mensajes

- Problema conocido: `retrieval_loss`
- Evidencia: `synthetic` — docs/I02_ROOTROUTER_EXPERIMENT.md P1, P5 (pérdida por resumen y recorte); docs/I02_ROOTROUTER_EXPERIMENT.md §11 (recall en historiales largos)
- Digest: `54c9be14e664e4037b2a224994f9d6dc66bca0f1903a4d953437b7dec9d9a38c`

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
4e5c60ea8285c88a0d97ccddbd6d941189f9e701f726df63313aaf4f14f8633e
735ff9936914164bb9b3f81abd50399602cf3d82c4d1eb55951807f5c26a8f49
d10c034917fce487aa55550b73869011c91430d9fde45a2ccb0cc6d073ec3b8a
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
4e5c60ea8285c88a0d97ccddbd6d941189f9e701f726df63313aaf4f14f8633e
735ff9936914164bb9b3f81abd50399602cf3d82c4d1eb55951807f5c26a8f49
f82da2f63c5a6e8e24398a4c5580d8d9499f1a5c68b580f6ba2c0a13dfa7ee77
```

## Lectura

1. **La recuperación es el techo determinista de la memoria**: cuando la evidencia no está en el contexto, ningún modelo puede responderla. S3 y S6 miden exactamente eso.
2. **La continuidad no depende del turno sino del checkpoint**: S2 muestra que sin checkpoint persistido se repite una tool y se pierde una decisión; con checkpoint, no.
3. **El presupuesto del turno no es el presupuesto de la familia**: S4 suma 60k con un tope de 48k en el padre y ningún agotamiento, porque el gasto del hijo no se imputa al padre.
4. **El ahorro de tokens no es el criterio**: S5 gasta 24.500 tokens y falla (catálogo textual) frente a 25.000 y éxito (tools nativas + load_tools).
5. **La obsolescencia es medible como acción**: S3 y S6 no preguntan "¿recuerda?" sino "¿actuó con la decisión vigente?".

