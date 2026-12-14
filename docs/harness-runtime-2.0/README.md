# Avril Harness — Runtime 2.0

**Fase:** auditoría y diseño. **Nada de este paquete se implementó.**
**Fecha:** 2026-12-14 · **Base auditada:** `Avril-Dashboard` @ `25bff20` · **Referencias:** los 8 proyectos del encargo (incluido Avril-Dashboard; 7 externos) + 3 runtimes que Avril ya aprovisiona.

---

## Cómo leer este paquete

| # | Documento | Qué responde |
|---|---|---|
| 1 | [`01-auditoria-arquitectura-actual.md`](01-auditoria-arquitectura-actual.md) | Qué es Avril hoy: las 9 responsabilidades, archivos, dependencias y los 10 acoplamientos que bloquean la independencia |
| 2 | [`02-auditoria-comparativa.md`](02-auditoria-comparativa.md) | Cómo resuelven los 7 proyectos externos las mismas responsabilidades, licencias, y qué copiar y qué no |
| 3 | [`03-arquitectura-objetivo.md`](03-arquitectura-objetivo.md) | Kernel + puertos + adaptadores, 6 modalidades de ejecución, infraestructura cognitiva y modelo de proceso |
| 4 | [`04-matriz-conservar-reutilizar.md`](04-matriz-conservar-reutilizar.md) | Conservar / modularizar / reutilizar / adaptar / construir, con esfuerzo y criterio de aceptación |
| 5 | [`05-plan-incremental.md`](05-plan-incremental.md) | 9 fases (P0–P8) para independizar el runtime sin romper nada, con rollback y puertas |
| 6 | [`06-benchmarks-longitudinales.md`](06-benchmarks-longitudinales.md) | Constructo, 6 escenarios, 10 métricas, arnés y amenazas a la validez |
| 7 | [`07-riesgos-y-criterios.md`](07-riesgos-y-criterios.md) | Registro de riesgos con disparadores, dependencias y criterios binarios por fase |
| A | [`08-anexo-grafos.md`](08-anexo-grafos.md) | Neo4j, Relate y alternativas: licencias, límites, coste y cuándo merece la pena |

**Lectura ejecutiva:** secciones 0 de `01` y `02`, y §1 de `03`. **Lectura para decidir:** §5 de `05` y §3 de `07`.

---

## Resumen ejecutivo (10 conclusiones)

1. **Avril ya es un sistema distribuido, no un monolito.** Siete superficies ejecutables (Next, worker, delegation runner, Agent Router, MCP, bridge, Convex). Lo que falta no es arquitectura: es **contrato**.
2. **El motor está atrapado en un route handler de 4.154 líneas.** `runAgentTurn` es un re-export del `POST`; el runner de delegaciones importa una ruta de Next. Esa es la dependencia que impide CLI, daemon, API y librería.
3. **La gobernanza es el mayor diferencial del código actual.** Presupuesto autorizado por misión con reserva y liquidación, estado `uncertain` para efectos externos, aprobaciones con claim atómico y cola durable con lease. Ninguno de los 7 proyectos externos tiene enforcement multi-tenant comparable.
4. **El contexto es el mayor déficit.** Resumen acumulativo sin recuperación, tope duro de 900 tokens, resultados de tools truncados y no persistidos, deriva por re-summarización. El propio equipo ya lo documentó (P1–P11 de I02).
5. **Ningún proyecto de referencia es el arnés que Avril necesita.** Todos son aplicaciones, librerías de framework o plugins de otro host. Adoptar cualquiera convierte a Avril en un fork.
6. **Hay dos diseños que sí hay que copiar (como algoritmo, MIT):** el DAG de summaries con punteros de lossless-claw y la compactación como vista + offload de deepagents. Y una especificación: el checkpoint de 9 secciones de openclaw.
7. **RootRouter es un activo interno, no un proveedor.** MIT, 1 mantenedor, 0 releases; sus grafos son decorativos (RepoGraph sin AST, Topology con stubs, Domain Graph inexistente). Sirve el **selector MMR**, no la infraestructura de grafos.
8. **Neo4j y Relate no se despliegan ahora.** Neo4j CE es GPLv3, una sola base, sin HA ni RBAC; Aura cuesta $65–146/GB-mes. Relate es una base embebida de 6 semanas, single-writer, sin bitemporal. El techo de Convex (4.096 rangos de índice, 3 saltos) alcanza para la primera versión.
9. **La longitudinalidad no la tiene nadie.** No existe el objeto "proceso de 90 días con obligaciones, decisiones con vigencia y cierre verificable". Es el producto, y es lo que hay que construir (P7).
10. **El plan es reversible en cada fase.** 9 fases, ~143 días-persona, con puertas go/no-go; P2 (kernel) es el único punto de no retorno y se acepta por paridad de *golden traces*, no por opinión.

---

## El cambio de marco

```
ANTES                              DESPUÉS
Dashboard = app + motor            Dashboard = cliente de /v1
Turno = POST de Next               Turno = kernel que emite eventos
Memoria = resumen + ventana        Memoria = L0–L3 con recuperación y artefactos
Estado = tablas de Convex          Estado = Convex + proceso + hechos bitemporales
Telemetría = tablas                Telemetría = spans + ledger + hash chain
Presupuesto = contador             Presupuesto = reserva, liquidación y estado incierto
Producto = "un chat con agentes"   Producto = "procesos que duran y se pueden demostrar"
```

---

## Lo que hay que decidir antes de implementar

1. **Licencia y nombre** del paquete (`@avril/harness-*`, Apache-2.0) y cuándo se abre (recomendado: interno hasta P5).
2. **Un solo escritor** desde el primer flag: el kernel escribe; el camino viejo solo lee.
3. **P2 como punto de no retorno**: no se empieza P6–P8 sin paridad de traces en P2.
4. **RootRouter**: se mantiene como infraestructura independiente y se consume por puerto; no se absorbe ni se copia (ADR-0001, aprobado).
5. **Benchmark público**: sí, es la mejor prueba de la tesis y el instrumento de aceptación de P6/P7.
6. **Avril Enterprise**: modo "cerebro detrás del seat" (API) antes que reemplazo del seat.

---

## Método y límites

- **Solo lectura hasta esta consolidación.** La auditoría y el diseño no modificaron código, no crearon infraestructura ni desplegaron nada. Los documentos se incorporan al repositorio en `docs/harness-runtime-2.0/` (solo documentación); la implementación sigue pendiente de aprobación.
- **Evidencia local:** lectura de código y documentación del working tree; conteos con `wc`/`grep`/`glob`. Las cifras (68 tablas, 53 tools, 4.154 líneas del route, 54 archivos de test) son del árbol auditado.
- **Evidencia externa:** lectura de repositorios, licencias y documentación pública de los 8 proyectos del encargo al 2026-12-14. No se ejecutaron salvo el SDK de RootRouter (116 aserciones propias en verde). Las cifras de estrellas/issues son una foto y no miden calidad.
- **Lo que no se verificó:** precios de Neo4j Enterprise (solo cotización), estado de soporte de Relate, rendimiento real del grafo de Avril (no hay datos de traversal todavía). Está marcado en cada documento.
- **Estimaciones de esfuerzo:** órdenes de magnitud (S/M/L/XL), no compromisos. Asumen 1–2 personas con conocimiento del código.

---

## Próximo paso

**P0 ejecutado el 2026-12-14** en modo offline y reproducible (sin llamadas facturables): ver [`harness/runtime-p0/`](../../harness/runtime-p0/README.md), con 6 escenarios, 9 variantes, línea base congelada y registro de los problemas conocidos.

Las decisiones de frontera aprobadas al iniciar P0 están en [`adr/0001-p0-decisions.md`](adr/0001-p0-decisions.md): RootRouter se mantiene independiente (no se copia), la continuidad prima sobre el ahorro de tokens, el provenance es obligatorio desde el diseño y los tres flujos (telemetría, provenance, auditoría) quedan separados.

**P1 ejecutado el 2026-12-14**: contratos v1, extracción de seis módulos puros, siete puertos, frontera RootRouter versionada y presupuesto de familia sin enforcement. Resultados y bloqueos en [`P1-EXTRACTION-RESULTS.md`](P1-EXTRACTION-RESULTS.md); modelo epistémico del provenance en [`adr/0002-provenance-epistemic-model.md`](adr/0002-provenance-epistemic-model.md).

El siguiente paso es aprobar **P2** (adaptador `StorePort` sobre Convex y `TurnRecorder` en `shadow`), que no se adelantó en P1.
