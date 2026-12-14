# 08 — Anexo: evaluación de infraestructura de grafos (Neo4j, Relate y alternativas)

**Pregunta:** ¿necesita Avril Harness Neo4j, Relate u otro motor de grafos para su capa de contexto?
**Respuesta corta:** no ahora. Sí un **modelo de grafo explícito** y un **puerto** que permita cambiar de motor cuando los números lo justifiquen.

---

## 0. Corrección de premisa: "Relate" no es un ORM sobre Neo4j

El encargo asume que Relate es una capa de modelado sobre Neo4j. No es así. Hay tres cosas distintas con ese nombre:

| Nombre | Qué es | Estado | Licencia |
|---|---|---|---|
| `relate.dev` | Dominio **parkeado** desde 2022 | Muerto | — |
| **Relate by Neo4j** (`relatedb.ai`, `github.com/relatedb/relate`) | **Base de datos de grafos embebida en Rust**, con Cypher 25/GQL, vector index y full-text en la misma query; binario único, in-memory, WAL + snapshot | 1.6.0 (dic-2026), repo creado nov-2026 (~6 semanas) | **Apache-2.0** |
| `@relate` (`neo4j-devtools/relate`) | Herramienta de escritorio de Neo4j (CLI + servidor GraphQL/REST para DBMS locales) | Activa, ~24 estrellas | **GPL-3.0** |

Si lo que se buscaba era un ORM GraphQL sobre Neo4j, el equivalente vivo es **`@neo4j/graphql`** (Apache-2.0).

---

## 1. Neo4j

### 1.1 Ediciones y licencia

| Producto | Licencia | Uso relevante |
|---|---|---|
| **Community (CE)** | **GPLv3** | Autohospedado, standalone. Uso interno permitido; distribución de una versión modificada activa obligaciones de copyleft |
| **Enterprise (EE)** | Comercial (por núcleo, cotización) | Clúster, RBAC, CDC, backup online |
| **AuraDB** | Comercial gestionado | Free $0 · Professional $65/GB-mes · Business Critical $146/GB-mes |

**Matiz que importa a legal:** Neo4j posiciona sus "developer offerings" (incluida CE) como "generally provided for free and internal, non-production use". Para un producto que se distribuye on-premise, GPLv3 es un riesgo de contaminación; para uso interno como servicio separado, no.

### 1.2 Límites de Community (los que rompen el caso Avril)

| Límite | Consecuencia |
|---|---|
| **Exactamente una base de datos estándar** | Adiós multi-tenant por base de datos |
| **Sin clustering ni failover** | Sin HA; una caída = downtime + restore |
| **Sin backup online** | Ventana de indisponibilidad en cada backup |
| **Sin RBAC fino, LDAP/AD ni Kerberos** | Aislamiento por tenant imposible a nivel de motor |
| **Sin CDC** (solo EE/Aura) | Sin feed de cambios para provenance |
| Vector index **sí** (HNSW) | Único punto a favor para el caso de recuperación |
| Formato estándar: 34.000 M nodos+relaciones | Irrelevante para Avril |

**Conclusión:** Neo4j CE no es una opción de producción para un arnés multi-tenant. EE/Aura sí, pero a un coste (dinero y operación) que hoy no se justifica.

### 1.3 Coste

- **Aura Pro**: $65/GB-mes (mínimo 1 GB) → **$780/año** por el GB más pequeño.
- **Aura Business Critical**: $146/GB-mes (mínimo 2 GB) → **$3.504/año**.
- **Convex storage**: $0,20/GB-mes → **$2,40/año** por GB.
- **Autohospedado**: VM + operación (parcheo, backups, TLS, monitorización, guardias). El coste no es la factura, es la atención.

El coste relevante no es almacenamiento: es **I/O por traversal**. Ver §5.3.

### 1.4 Modelo temporal

No hay soporte bitemporal nativo. Neo4j documenta **patrones** de versionado (nodo `Version`, `validFrom`/`validTo` en propiedades). CDC (EE) da un feed de cambios por transacción, pero la propia documentación advierte que **no replica metadata** (fecha de creación, usuario, ids internos): no es un audit log.

---

## 2. Relate by Neo4j

### 2.1 Qué es

- Motor **property graph embebido en un solo binario** (Rust), in-memory, con persistencia WAL + snapshot (Parquet/JSON/Markdown o `.rl`).
- **Cypher 25/GQL** con matching moderno (quantified path patterns, label expressions), DDL de índices y constraints, **vector index + búsqueda híbrida vector+full-text** en la misma query.
- Superficies: CLI, Rust, Python, Node, WASM, Java, .NET, Go, Swift, C; `serve` con Bolt, HTTP Query API v2 y **MCP**.
- Interoperabilidad: `pull`/`push` de subgrafos contra Neo4j/Aura.

### 2.2 Límites duros

| Límite | Consecuencia para Avril |
|---|---|
| **Todo el grafo vive en RAM** | Tamaño = RAM de la máquina |
| **Un solo proceso escritor por store** | Sin concurrencia multi-runtime |
| **Sin clúster** | Sin HA |
| **Sin multi-tenant** (tres namespaces fijos por store) | Un store por tenant como mínimo |
| **Sin soporte temporal/bitemporal** | Habría que modelarlo encima |
| Transacciones de un nivel, sin savepoints; sin detección de write skew | Integridad limitada |

### 2.3 Gobernanza y riesgo

- **Apache-2.0** (permisiva).
- **Solo issues, no se aceptan PRs externos**; sin fundación ni steering body; sin contacto de seguridad publicado.
- 6 semanas de vida al corte; el README de 1.0.0 decía "experimental Neo4j Labs project"; el de 1.6.0 ya no, pero no hay declaración explícita de GA.
- Salida: export a JSON/Parquet/Markdown y `push` a Neo4j.

**Veredicto:** excelente para **memoria local de agente, análisis efímero y tests de CI** (un `.rl` por sesión, grafo en RAM, Cypher, vector). **No** como *system of record*: single-writer, sin HA, sin bitemporal, proveedor único y juventud extrema.

---

## 3. Alternativas

| Motor | Licencia | Modelo | HA | Bitemporal nativo | Vector | Estado | Veredicto |
|---|---|---|---|---|---|---|---|
| **Convex + grafo** | Propia | Documentos + índices | Gestionada | Vía modelo | Solo en `actions` | Producción | **Ahora** |
| **Neo4j CE** | GPLv3 | Property graph / Cypher | No | No (patrones) | Sí | Maduro | Solo evaluación |
| **Neo4j EE/Aura** | Comercial | Property graph / Cypher | Sí | No (patrones; CDC) | Sí | Muy maduro | Si se cruza el umbral |
| **Relate** | Apache-2.0 | Property graph / Cypher 25 | No | No | Sí | 6 semanas | Proyección local |
| **Kùzu** | MIT | Property graph / Cypher | No | No | Sí | **Archivado oct-2025** | **Descartado** |
| **Memgraph** | BSL 1.1 → Apache a 4 años | Property graph / openCypher | Replicación; failover solo EE | No | Sí | Activo | Self-host si cabe en RAM |
| **FalkorDB** | SSPLv1 o AGPLv3 | Property graph / subconjunto Cypher | Sí | No | Sí | Activo | Riesgo legal |
| **Oxigraph** | Apache-2.0 | RDF / SPARQL | No | No | No | "Heavy development" | Solo RDF |
| **SQLite + CTE** | Dominio público | Tablas + CTE | No | No | `vec1` oficial (v0.8) | Maduro | Tests/local |
| **Postgres + pgvector (+ AGE)** | Apache-2.0 / PostgreSQL | SQL (+ Cypher vía AGE) | Sí | **Sí, con `tstzrange` + `EXCLUDE`** | pgvector 1.0 | Activo | **Mejor si bitemporal es requisito** |
| **TerminusDB** | Apache-2.0 | RDF con versionado | Limitado | **Sí (time-travel)** | No | Activo | Alternativa si la auditoría manda |
| **XTDB** | MPL-2.0 | SQL inmutable bitemporal | Sí | **Sí (por diseño)** | No | Activo | Log bitemporal, no grafo |

**Notas que evitan trampas:**

- **Kùzu está archivado** (oct-2025). No es candidato para código nuevo.
- **Memgraph Community es BSL 1.1** (source-available, no OSI): producción interna permitida, ofrecerlo como servicio requiere licencia comercial.
- **FalkorDB es SSPLv1 o AGPLv3**: SSPL no es OSI y AGPL es copyleft de red. Revisión legal obligatoria.
- **AGE** tiene actividad baja (issue "AGE in Production" cerrado como `not_planned`). Si se usa Postgres, conviene modelar el grafo como tablas + CTE y no depender de AGE.
- **pgvector 1.0** es la opción de vector más madura si ya hay Postgres.

---

## 4. Los límites de Convex que definen el techo

Verificados en la documentación oficial de Convex:

| Límite por `query`/`mutation` | Valor |
|---|---|
| Datos leídos | 16 MiB |
| Documentos escaneados | 32.000 |
| **Rangos de índice leídos** | **4.096** |
| Documentos escritos | 16.000 |
| Tamaño de documento | 1 MiB |

**El que manda es 4.096 rangos de índice.** Cada salto de un nodo a sus vecinos consume al menos una llamada indexada. Con fan-out medio `f` y profundidad `d`, los nodos visitados son ≈ `(f^(d+1) − 1)/(f − 1)`:

| Fan-out | 3 saltos | 4 saltos | 5 saltos | 6 saltos |
|---|---|---|---|---|
| 5 | 156 | 781 | **3.906** (al borde) | 19.531 ✗ |
| 10 | 1.111 | **11.111 ✗** | — | — |
| 20 | 8.421 ✗ | — | — | — |

**Además:** la **búsqueda vectorial de Convex solo se puede ejecutar dentro de `actions`**, no en `queries` reactivas. Es decir: la recuperación vectorial no puede ser reactiva; tiene que ser una llamada explícita del runtime.

**Consecuencia de diseño:** traversal ≤3 saltos con fan-out alto, ≤4–5 con fan-out bajo; precomputar vecindades cuando haga falta; y medir `docs scanned`, `rangos` y `bytes` por consulta desde el día uno.

---

## 5. Modelo de datos: bitemporalidad y provenance

### 5.1 Los dos ejes

- **Valid time (VT):** cuándo era verdad en el mundo (un contrato válido del 1-ene al 31-dic aunque se registre en marzo).
- **Transaction time (TT):** cuándo el sistema lo creyó (si en abril se corrige un error de marzo, la creencia de marzo no cambia).

Bitemporal = ambos. Permite "¿qué creíamos en marzo sobre lo que era válido en enero?" y "¿qué creemos ahora sobre enero?".

Ningún property graph mainstream (Neo4j, Memgraph, FalkorDB, Relate) tiene bitemporal nativo. Las excepciones del mercado son **TerminusDB** y **XTDB**.

### 5.2 Patrones

| Patrón | Ventaja | Límite |
|---|---|---|
| Propiedades temporales en la arista | Barato | `valid_to` se muta: se pierde la historia de correcciones |
| Versionado de entidad (nodo `Version`) | Historial explícito | Duplica nodos, traversal más caro |
| **Reificación de arista (assertion node)** | **Provenance por elemento**, append-only | Más nodos y joins |
| **Event sourcing** | Auditoría total, rebuild, CQRS | Complejidad de proyecciones |
| Snapshot + delta (SCD2) | Analítica simple | No es grafo, no captura procedencia |

**Combinación recomendada: (4) event sourcing + (3) assertion reificada.** El log de eventos es la verdad; el grafo de assertions es la proyección consultable; la arista "física" es solo un índice de traversal.

### 5.3 Esquema canónico (independiente del motor)

```text
(:Entity {id, type, tenantId, createdTx})
(:Assertion {
   id, subjectId, predicate, objectId,
   validFrom, validTo,        // VT (null = vigente)
   txFrom, txTo,              // TT (append-only)
   source, sourceType,        // tool | web | human | model
   actorId, runId, confidence,
   evidenceRef, supersedesId
})
(:Assertion)-[:SUBJECT]->(:Entity)
(:Assertion)-[:OBJECT]->(:Entity)
(:Assertion)-[:EVIDENCE]->(:Artifact)
```

Reglas:
1. **Nunca se actualiza una assertion**: se cierra (`txTo = now`) y se inserta otra con `supersedesId`.
2. **La arista materializada** lleva `assertionId` y `validFrom/validTo`.
3. Consultas `as-of`:
   - VT: `validFrom <= T AND (validTo IS NULL OR validTo > T)`
   - TT: `txFrom <= T AND (txTo IS NULL OR txTo > T)`
   - Bitemporal: ambas.
4. **Provenance por elemento = la assertion**. No hace falta PROV completo para empezar, pero el esquema debe mapear a **W3C PROV-O** sin migración:

| PROV-O | Avril |
|---|---|
| `Entity` | Artefacto, documento, hecho |
| `Activity` | Run, tool call, paso |
| `Agent` | Modelo, prompt, humano, servicio |
| `wasGeneratedBy` | `(:Artifact)-[:GENERATED_BY]->(:Run)` |
| `wasDerivedFrom` | `(:Artifact)-[:DERIVED_FROM]->(:Artifact)` |
| `wasAttributedTo` | `(:Assertion)-[:ATTRIBUTED_TO]->(:Agent)` |
| `qualified influence` | `:Assertion` con `role`, `time`, `source` |

---

## 6. Criterios cuantitativos para promover a motor dedicado

| Señal | Convex/embebido | Zona gris | Promover |
|---|---|---|---|
| Aristas | <1–5 M | 5–20 M | >20 M |
| Working set | <1–2 GB | 2–8 GB | >8 GB |
| Profundidad típica | ≤3 saltos | 3–4 con fan-out bajo | ≥4–5 |
| Fan-out medio | ≤5 | 5–15 | >15 con profundidad ≥3 |
| Latencia p95 objetivo | >150–200 ms aceptable | 50–150 ms | <50 ms sostenido |
| QPS de traversal | <1–2 | 2–10 | >10 |
| Escritores concurrentes | 1–3 | 3–10 | >10 |
| Bitemporal/auditoría | event sourcing en app | Postgres ranges | requisito legal → Postgres/TerminusDB/XTDB |

### La fórmula que casi nadie calcula

```
coste_IO_Convex ≈ max(0, QPS × bytes_por_query × 2.63e6 / 1e9 − 50 GB) × $0.20
```

Con ~400 KB leídos por query (≈2.000 aristas × 200 B):

| QPS | GB/mes leídos | Coste I/O Convex | Aura Pro 1 GB | Aura BC 2 GB |
|---|---|---|---|---|
| 0,1 | 105 | ~$11 | $65 | $146 |
| 1 | 1.052 | **~$200** | $65 | $146 |
| 10 | 10.520 | **~$2.094** | $65 | $146 |

**Lectura:** Convex es imbatible en reposo y QPS bajo; a partir de ~0,3–1 QPS de traversal pesado, un motor dedicado puede salir más barato. La decisión no es "GB almacenados", es **bytes leídos por segundo × horas**. Hay que instrumentarlo antes de decidir.

### Regla de decisión

```
si aristas < 5M y profundidad ≤ 3 y fan-out ≤ 5 y p95 > 150 ms aceptable:
    Convex + GraphPort
sino si cabe en RAM y (pocos tenants) y QPS > 2:
    Relate/FalkorDBLite como proyección local  o  Memgraph self-host
sino si multi-tenant o HA/SLA o > 20M aristas:
    Aura Pro (gestionado) o Neo4j EE (si ya hay equipo Cypher)
sino si bitemporal/auditoría es requisito legal:
    Postgres + pgvector + tstzrange/EXCLUDE
```

---

## 7. Plan recomendado (evaluar sin desplegar)

### Fase 0 — ahora, coste ≈0

1. Definir el modelo canónico (nodos, aristas, assertions) y escribirlo en el esquema de Convex.
2. Implementar **`GraphPort`** con una implementación `ConvexGraph`: `neighbors()`, `traverse()`, `asOf()`, `vectorSearch()`.
3. Instrumentar: documentos escaneados, rangos de índice, bytes leídos, p50/p95 por query, QPS de traversal.
4. Test de carga con el grafo real: 3 saltos × fan-out 10 y 4 saltos × fan-out 5, para encontrar el límite de 4.096.

### Fase 1 — si duele el traversal, no la escala

- Proyección embebida con **Relate** o **FalkorDBLite** para análisis offline, CI y consultas de grafo no reactivas. Se reconstruye desde Convex; borrarla no pierde nada.

### Fase 2 — si se cruza el umbral (con datos)

- **Gestionado:** Aura Pro con `pull`/`push` desde Convex; medir latencia y coste real.
- **Self-host:** Memgraph si cabe en RAM; Neo4j EE si se necesita Cypher completo y HA. **Nunca Neo4j CE como producción multi-tenant.**
- **Bitemporal legal:** Postgres + pgvector + `tstzrange`/`EXCLUDE`.

### Anti-patrones

- Neo4j CE como *system of record* multi-tenant.
- Adoptar Kùzu (archivado) o AGE como núcleo nuevo.
- Confundir CDC con audit log.
- Modelar bitemporal solo con `valid_from/valid_to` mutables.
- Meter FalkorDB en producto distribuido sin revisar SSPL/AGPL.
- Desplegar cualquier motor **antes** de tener el modelo de proceso y la instrumentación.

---

## 8. Veredicto final

| Pregunta | Respuesta |
|---|---|
| ¿Necesitamos Neo4j hoy? | **No.** CE no es apta para multi-tenant; EE/Aura no se justifica sin datos de traversal |
| ¿Necesitamos Relate hoy? | **No como store.** Sí como posible proyección local/CI más adelante |
| ¿Necesitamos un grafo? | **Sí, el modelo.** Nodos, aristas, assertions y `asOf()` sobre Convex |
| ¿Qué construimos? | `GraphPort` + proyección sobre Convex + instrumentación |
| ¿Qué medimos para decidir? | Bytes/rangos leídos por query, QPS de traversal, p95, coste mensual |
| ¿Cuándo revisamos? | Al cerrar P7 del plan, con la tabla de §6 rellenada con datos reales |

**El error caro no es elegir Neo4j: es desplegar un motor con HA a medias para un grafo que aún no existe, o convertir una proyección derivable en dependencia operativa.**
