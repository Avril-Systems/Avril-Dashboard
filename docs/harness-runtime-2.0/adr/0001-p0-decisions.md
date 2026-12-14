# ADR-0001 — Decisiones de frontera para Avril Harness (aprobadas al iniciar P0)

- **Estado:** Aceptada
- **Fecha:** 2026-12-14
- **Contexto:** cierre de la fase de auditoría/diseño y arranque de P0 del plan [`05-plan-incremental.md`](../05-plan-incremental.md).
- **Evidencia:** [`harness/runtime-p0/`](../../../harness/runtime-p0/README.md) (6 escenarios, 9 variantes, línea base reproducible).

---

## Decisión 1 — RootRouter es infraestructura de contexto independiente

**Se decide:** Avril Harness **no duplica ni absorbe** la implementación de RootRouter. La integración se hace a través de un puerto (`ContextSelectionProvider`): Avril hidrata candidatos y presupuesto, RootRouter devuelve ids seleccionados.

**Por qué:**

- Evita dos copias divergentes del mismo motor de selección.
- Mantiene la frontera de responsabilidad: RootRouter es dueño de su ranking/índice; Avril es dueño del proceso, la gobernanza y la procedencia.
- El análisis comparativo mostró que los grafos de RootRouter son delgados y cambiantes; copiarlos habría congelado una versión inmadura dentro del kernel.

**Consecuencias:**

- Se **reclasifica** la recomendación previa de "vendorizar el selector" (documento 04, R1): queda **no adoptada**.
- El kernel debe funcionar con `provider === null` (degradación a contexto sin recall) y con un `FakeSelectionProvider` en tests.
- La integración real (SDK en proceso o servicio) tendrá su propio ADR antes de P2.

---

## Decisión 2 — El criterio principal es continuidad y ejecución longitudinal

**Se decide:** el éxito de Avril Harness se mide por continuidad del conocimiento y ejecución a lo largo del proceso. **El ahorro de tokens es una consecuencia, no el criterio.**

**Por qué:** P0 lo demuestra en S5: el camino que gasta menos tokens (24.500) falla el objetivo; el que gasta más (25.000) lo cumple.

**Consecuencias:**

- Las métricas primarias son recuperación, continuidad tras interrupción, cumplimiento de objetivos, uso de información obsoleta y costo por proceso cerrado.
- La reducción de contexto se reporta, pero no justifica por sí sola un cambio de arquitectura.
- Los benchmarks de P6/P7 se juzgan con esas métricas, no con "tokens ahorrados".

---

## Decisión 3 — Provenance desde el diseño, en cada unidad de conocimiento

**Se decide:** toda unidad de conocimiento declara **origen, autoría, temporalidad, evidencia y relaciones de derivación**. El contenido no se copia al flujo de provenance: se referencia por hash.

**Por qué:** sin esas cinco dimensiones no se puede responder "¿de qué documento y versión sale esta decisión?" ni distinguir una hipótesis de un hecho confirmado. El Blueprint ya usa confianza epistémica (`confirmed/researched/hypothesis/unknown`); el provenance la extiende al resto.

**Consecuencias:**

- Esquema `KnowledgeUnit` en [`harness/runtime-p0/lib/provenance.mjs`](../../../harness/runtime-p0/lib/provenance.mjs), mapeable a W3C PROV-O.
- Las decisiones se modelan como unidades con `temporality.validFrom/validTo` y `supersedes`.
- El backfill de datos existentes será metadata-only (P1, recomendación 10).

---

## Decisión 4 — Tres flujos separados y anclaje opcional en Celo

**Se decide:** separar **telemetría operacional**, **provenance del conocimiento** y **auditoría verificable de acciones**. La auditoría es metadata-only, encadenada por hash, y su anclaje vive detrás de un puerto (`provider: 'none' | 'celo'`), deshabilitado por defecto.

**Por qué:**

- Un mismo registro no puede servir para depurar (necesita payloads), para explicar conocimiento (necesita contenido/derivación) y para auditar (no debe contener contenido).
- El anclaje en Celo fue aprobado como posibilidad, no como requisito; habilitarlo exige red, llaves y costo, y solo debe exponer el hash raíz.

**Consecuencias:**

- `lib/trace.mjs`, `lib/provenance.mjs` y `lib/audit.mjs` no se importan entre sí (solo comparten `canonical`).
- `anchorRoot()` devuelve `anchored: false` en P0 y no hace red.
- Cualquier uso futuro de Celo requiere un ADR propio con análisis de DPA y costo.

---

## Lo que este ADR no decide

- El motor de grafos (Neo4j/Relate): sigue abierto y se decide con datos de traversal (documento 08).
- El enforcement del presupuesto de familia: se diseña en P1 y se implementa en P2.
- La licencia y el nombre del paquete: pendiente de aprobación de producto.
