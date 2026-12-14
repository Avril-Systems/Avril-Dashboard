# 07 — Riesgos, dependencias y criterios de aceptación por fase

---

## 1. Registro de riesgos

Escala: probabilidad (A/M/B) e impacto (A/M/B). "Disparador" es la señal observable que activa la mitigación; sin disparador, un riesgo no se gestiona.

### 1.1 Riesgos técnicos

| # | Riesgo | P | I | Disparador | Mitigación | Dueño |
|---|---|:-:|:-:|---|---|---|
| T1 | La extracción del kernel se convierte en reescritura y duplica el sistema | A | A | Un *seam* lleva >5 días sin paridad de trace | Extraer por seams; si no hay paridad, revertir y replantear; no avanzar con dos motores divergentes | Runtime |
| T2 | Divergencia entre camino viejo y nuevo (doble escritura) | M | A | `doctor` detecta entidades escritas por dos caminos | Un solo escritor por entidad desde el primer flag; el viejo solo lee | Runtime |
| T3 | Regresión de calidad invisible (peor respuesta, mismos tokens) | A | A | Caída de aciertos en el set de 100 traces o subida de tool errors | Golden traces + suite + canario por organización; puertas de P6 | Runtime + Producto |
| T4 | El contexto v2 mejora recall pero encarece el turno | M | M | Coste medio/turno > +10% | Puertas pre-registradas I02 §12.5; quedarse en `legacy` si no pasa | Contexto |
| T5 | Bitemporalidad mal modelada (se mutan intervalos) | M | A | Consultas `as-of` inconsistentes en tests | Esquema append-only; constraints en tests; revisión de modelo antes de P7 | Datos |
| T6 | Grafos desactualizados o inconsistentes | M | M | `doctor` con drift > 0,5% | Proyecciones reconstruibles + rebuild programado; nunca fuente de verdad | Datos |
| T7 | Límites de Convex (4.096 rangos, 16 MiB, vector solo en actions) | A | M | Errores de límite en traversal o búsqueda | Traversal ≤3 saltos; precomputar; `GraphPort` para migrar; medir bytes leídos | Datos |
| T8 | El adaptador Convex sin tipos esconde errores | A | M | Errores en runtime por nombre de función mal escrito | Codegen de `api`; typecheck estricto; tests de contrato | Plataforma |
| T9 | Fuga de secretos a prompts/artefactos | B | A | Un secreto aparece en un artifact o trace | Redacción en TelemetryPort; allowlist de credenciales; tests de inyección | Seguridad |
| T10 | Aprobaciones bypasseadas por una ruta nueva | B | A | Propuesta ejecutada sin claim | Todas las rutas pasan por el mismo comando del kernel; test de "una propuesta se ejecuta una vez" | Gobernanza |
| T11 | Compatibilidad rota de la API de chat | M | M | Errores 4xx nuevos en clientes | Proxy 1:1 durante 2 releases; contrato congelado | API |
| T12 | Deuda de migración del Dashboard | M | B | Páginas con datos vacíos en canario | Proxy + migración por página + feature flag | Frontend |

### 1.2 Riesgos de producto y negocio

| # | Riesgo | P | I | Disparador | Mitigación | Dueño |
|---|---|:-:|:-:|---|---|---|
| P1 | El alcance crece (grafos, bitemporal, benchmark) y retrasa el runtime | A | A | Una fase lleva >150% de su estimación | Fases entregables; "no se empieza P7 sin P5 en producción" | Producto |
| P2 | El benchmark se convierte en un proyecto de investigación | M | M | >3 semanas sin corrida piloto | Piloto de 1 escenario primero; publicar resultados parciales | I+D |
| P3 | Los clientes actuales (seats Hermes/OpenClaw) no migran | M | M | 0 adopción del modo seat | Modo "cerebro detrás del seat" (API), no reemplazo | Producto |
| P4 | Open source sin comunidad (bus factor) | M | M | 0 contribuidores externos en 3 meses | Documentación + benchmark + licencia Apache-2.0 + issues etiquetados | Comunidad |
| P5 | Confusión de marca (¿Avril Harness vs Dashboard vs Enterprise?) | M | B | Mensajes contradictorios en web | Jerarquía: Harness = motor; Dashboard = UI; Enterprise = seats; Lab = experimentos | Marketing |

### 1.3 Riesgos legales y de proveedor

| # | Riesgo | P | I | Mitigación |
|---|---|:-:|:-:|---|
| L1 | Licencia GPLv3 de Neo4j Community | M | A | No desplegar CE en producto distribuido; decisión de legal antes de P7.2 |
| L2 | SSPL/AGPL de FalkorDB; BSL de Memgraph | M | A | No adoptar sin revisión legal; preferir Apache-2.0/MIT |
| L3 | Dependencia de un proveedor con bus factor 1 (RootRouter) | A | M | Vendorizar el selector; no depender del paquete |
| L4 | Cambio de licencia o de rumbo de un tercero (paperclip EE, letta) | M | M | Solo patrones, no dependencias |
| L5 | Telemetría por defecto a terceros | B | A | Cero telemetría saliente por defecto; opt-in explícito por tenant |
| L6 | Datos de tenant en servicios no cubiertos por DPA | B | A | Todo el estado en Convex del tenant; sin Celo ni SaaS de memoria |

### 1.4 Riesgos operativos

| # | Riesgo | P | I | Mitigación |
|---|---|:-:|:-:|---|
| O1 | El worker y el daemon compiten por la misma cola | M | M | Claim atómico ya existente; un `WORKER_ID` por proceso; test de concurrencia |
| O2 | El scheduler interno dispara de más | M | B | Coalescing y lease; métricas de disparos por minuto |
| O3 | Coste descontrolado en la migración (dobles corridas) | M | M | Presupuesto por entorno; apagar el camino viejo en dev tras P2 |
| O4 | Incidente en producción sin runbook del runtime nuevo | M | A | Runbook por fase + `avril doctor` + rollback por flag |

---

## 2. Dependencias

### 2.1 Internas (orden obligatorio)

```
P0 ──► P1 ──► P2 ──► P3 ──► P4 ──► P5 ──► P6 ──► P7 ──► P8
                │                 │
                └────► (delegación in-process desde P2)
                                  └────► Dashboard migra en P5
P6 (benchmark) depende de P0 (trazas) y P2 (kernel); la corrida completa puede esperar a P6
```

- **P2 no se puede saltar**: todo lo demás depende del kernel.
- **P6 depende de P0** (trazas) y de P2 (kernel), no de P5.
- **P7 depende de P6** (necesita el contexto v2 para que el proceso sea navegable).
- **P8 puede adelantarse parcialmente** (imagen Docker del daemon en P4) si hay presión comercial.

### 2.2 Externas

| Dependencia | Estado | Impacto si falla | Plan B |
|---|---|---|---|
| Convex (SaaS) | En producción | Caída total | Export periódico + runbook; evaluar self-hosted en P8 |
| Venice / DeepSeek / NIM | Contratos y keys | Sin inferencia | Fallback textual y proveedor alterno (ya existe resolución `auto`) |
| GitHub/Exa para prospección | Keys | Actividades bloqueadas | Adaptador devuelve `blocked` honesto |
| Google Workspace / DigitalOcean OAuth | Implementado | Extensiones caídas | Modo `needs_human` |
| RootRouter (servicio externo, ADR-0001) | Servicio/SDK independiente | Sin selección de contexto | `FakeSelectionProvider` + degradación a `null` (el turno sigue sin recall) |
| Suite de verificación (54 tests) | En verde | Sin red de seguridad | No se empieza P2 sin ella verde |

### 2.3 Del equipo

| Necesidad | Por qué | Cuándo |
|---|---|---|
| 1–2 devs con conocimiento del turno | P2 es la fase crítica | P0–P2 |
| 1 dev de datos | P7 (bitemporal, grafos, proyecciones) | P6–P7 |
| 1 persona de producto/evals | Benchmark y puertas de calidad | P0 y P6 |
| Revisión legal | Licencias (Neo4j, FalkorDB, Memgraph) y DPA | Antes de P7.2 y P8 |
| Acceso a un entorno de staging con datos reales anonimizados | Golden traces y canario | P0 |

---

## 3. Criterios de aceptación por fase

Cada criterio es **binario** y verificable por una persona que no escribió el código.

### P0 — Línea base

- [ ] 100 turnos con trace completo y hash de secuencia.
- [ ] Replay determinista en ≥95% de los traces (misma secuencia, mismos hashes de payload).
- [ ] Coste medido por turno coincide ±2% con `inferenceUsage`.
- [ ] `contextBreakdown` suma el prompt real ±5%.
- [ ] Cero cambios de comportamiento observable (diff de respuestas vacío en el set de 100).

### P1 — Módulos puros

- [ ] `harness-core` no importa `convex`, `next`, `react`, `node:*` (regla de lint en CI).
- [ ] `harness-contracts` es la única fuente de contratos; `src` y `script` lo consumen.
- [ ] `npm run typecheck` y los 54 checks en verde.
- [ ] Build reproducible del worker; sin imports de `.ts` desde `.mjs`.

### P2 — Kernel

- [ ] `route.ts` <150 líneas y solo adapta HTTP ↔ kernel.
- [ ] Golden trace idéntico en 100 turnos reales (excluyendo timestamps/ids).
- [ ] Mismos efectos en Convex: `agentToolCalls`, `agentCheckpoints`, `inferenceUsage` (campos antiguos).
- [ ] `agents:check`, `harness:*`, `memory:check`, `memory:hardening:check`, `chat:*`, `tools:check`, `extensions:check` en verde.
- [ ] Mismo `stopReason` en los escenarios de agotamiento de presupuesto.
- [ ] Latencia p95 ≤ +5%.
- [ ] Una propuesta se ejecuta exactamente una vez bajo concurrencia (test).
- [ ] Rollback por flag probado en staging.

### P3 — CLI

- [ ] Turno completo por CLI contra Convex de dev con tools, presupuesto y checkpoint.
- [ ] `avril replay` reproduce un trace sin red ni modelo.
- [ ] `avril doctor` diagnostica backend, credenciales, versión y límites.
- [ ] Salida JSON y eventos estable (documentada).

### P4 — Daemon

- [ ] Procesa la cola con la app Next **apagada**.
- [ ] Dos daemons conviven sin duplicar actividades (test de concurrencia).
- [ ] Metacognición corre sin la app (scheduler interno).
- [ ] `worker-reactive-check` y `worker-status-counter-check` en verde.
- [ ] `SIGTERM` drena y cierra leases; `SIGHUP` recarga política.
- [ ] `/health`, `/ready`, `/metrics` con umbrales.

### P5 — API

- [ ] `/v1/turns` con SSE, reconexión y `Last-Event-ID`.
- [ ] Contrato congelado, OpenAPI publicado, versión en la ruta.
- [ ] `POST /api/chat/respond` sigue funcionando como proxy (mismos códigos de error).
- [ ] Dashboard migrado por páginas; A/B por organización.
- [ ] Rate limit por tenant y actor explícito en cada comando.
- [ ] Pruebas de aislamiento: org A no ve org B (adversariales).

### P6 — Contexto v2

- [ ] Todas las puertas de I02 §12.5 superadas (tokens, calidad, dato obsoleto, inyección, latencia, coste, robustez).
- [ ] Resultados de tools > umbral persistidos como artefacto con `sha256` y recuperables por `read_artifact`.
- [ ] `CONTEXT_ENGINE=legacy|v2|shadow` con rollback probado.
- [ ] 0 fallos de turno atribuibles al recall en 500 turnos.
- [ ] Informe A/B/C publicado (incluye el brazo C determinista).

### P7 — Proceso y bitemporal

- [ ] Proceso de prueba de 30 días cerrado con evidencia completa.
- [ ] Consultas `as-of` correctas en 100% de los casos de prueba (valid time y transaction time).
- [ ] `process.tick` detecta obligación vencida, decisión obsoleta y trabajo re-ejecutado.
- [ ] `doctor` de proyección sin drift >0,5%.
- [ ] `GET /v1/processes/{id}/proof` verificable por un tercero.
- [ ] Instrumentación de bytes/rangos leídos por traversal; dentro del límite de Convex o decisión de `GraphPort` documentada.

### P8 — Empaquetado

- [ ] Instalación en VM limpia <15 minutos.
- [ ] `avril doctor` verde; `docker compose up` funcional.
- [ ] Upgrade con migración aditiva verificada (sin pérdida).
- [ ] Backup/restore documentado y probado.
- [ ] Seat compatible con `POST /api/companies` del launcher.
- [ ] Documentación: instalación, configuración, límites, licencia.

---

## 4. Puertas de decisión (go/no-go)

| Puerta | Cuándo | Pregunta | Si es "no" |
|---|---|---|---|
| **G0** | Fin de P0 | ¿Tenemos paridad medible? | No empezar P2 |
| **G1** | Fin de P2 | ¿El kernel es indistinguible del camino viejo? | Revertir flag y replantear extracción |
| **G2** | Fin de P4 | ¿El daemon sostiene la operación sin la app? | Mantener worker actual; posponer P5 |
| **G3** | Fin de P5 | ¿La API es estable y el Dashboard no rompe? | Extender proxy; no abrir API a terceros |
| **G4** | Fin de P6 | ¿El contexto v2 gana en las puertas? | Quedarse en `legacy` + recuperación determinista |
| **G5** | Fin de P7 | ¿El proceso longitudinal es demostrable y medible? | No vender "longitudinal" todavía; volver a P6 |
| **G6** | Fin de P8 | ¿Se instala y opera sin nosotros? | No abrir self-host; seguir gestionado |

---

## 5. Qué haría fracasar este plan (y cómo saberlo a tiempo)

1. **Tratar P2 como "mover código"**: si en la semana 3 no hay un seam con paridad, el alcance está mal entendido. Señal: días sin cerrar un seam.
2. **Construir el proceso antes del kernel**: si P7 empieza antes de P5, se construye sobre arena. Señal: tablas de proceso sin runtime que las escriba.
3. **Medir sin línea base**: si P6 se evalúa sin los traces de P0, no hay comparación posible. Señal: "mejoró" sin números.
4. **Confundir benchmark con producto**: si el benchmark no produce una tabla reproducible en 4 semanas, se convierte en distracción. Señal: >3 semanas sin corrida piloto.
5. **Un solo escritor ambiguo**: si el camino viejo y el nuevo escriben la misma entidad, la traza miente. Señal: `doctor` con duplicados.

---

## 6. Resumen ejecutivo de riesgos

| Categoría | Riesgo dominante | Probabilidad de éxito con mitigación |
|---|---|---|
| Técnico | T1/T2 (reescritura y doble escritor) | Alta si se respetan las puertas de paridad |
| Producto | P1 (alcance) | Media; depende de disciplina de fases |
| Legal | L1/L2 (licencias de grafos) | Alta si no se despliega nada antes de P7 |
| Operativo | O1 (dos workers) | Alta; el claim atómico ya existe |
| Comunidad | P4 (bus factor) | Media; el benchmark y la licencia son la palanca |

**La conclusión operativa:** el plan es seguro si se acepta que **P2 es el único punto de no retorno** y que **nada de P6–P8 se empieza sin P2 cerrado con paridad**.
