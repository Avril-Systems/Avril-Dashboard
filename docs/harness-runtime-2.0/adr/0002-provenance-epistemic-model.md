# ADR-0002 — Modelo epistémico del provenance: el hash no es la verdad

- **Estado:** Aceptada
- **Fecha:** 2026-12-14
- **Contexto:** P1 (contratos y extracción). Aprobado con la precisión: «Provenance debe distinguir evidencia, observación, afirmación, interpretación y conocimiento derivado. Un hash demuestra integridad, no veracidad».

---

## Decisión

Cada unidad de conocimiento (`KnowledgeUnit`) separa tres dimensiones que no se pueden colapsar:

| Dimensión | Campo | Qué responde |
|---|---|---|
| **Clase de enunciado** | `epistemic.type` ∈ `evidence`, `observation`, `claim`, `interpretation`, `derived` | ¿Qué tipo de cosa estoy afirmando? |
| **Confianza** | `epistemic.trust` ∈ `confirmed`, `researched`, `hypothesis`, `untrusted` | ¿Cuánto se confía en ello? |
| **Verificación** | `epistemic.verification.status` ∈ `unverified`, `verified`, `refuted`, `inconclusive` + `method`, `verifiedBy`, `verifiedAt` | ¿Alguien lo comprobó, cómo y cuándo? |

El `contentHash` **solo** prueba que el contenido no cambió. No prueba que sea cierto, ni que la fuente sea competente, ni que siga vigente.

### Significado operativo de cada clase

- **evidence**: el documento, mensaje o artefacto que sirve de soporte. Su valor es la trazabilidad, no la verdad.
- **observation**: lo que un sistema midió o una herramienta devolvió. Verificable por ejecución, no por corrección.
- **claim**: lo que alguien afirma (decisión de un humano, mensaje de un usuario). Puede ser falso.
- **interpretation**: lectura o resumen producido por un agente. Nunca es evidencia por sí mismo.
- **derived**: conclusión que resulta de aplicar una regla o derivación explícita a otras unidades; su validez depende de las fuentes y de la regla.

### Reglas duras

1. Una unidad **no puede** omitir `epistemic`; el validador la rechaza.
2. Una unidad `verified` **exige** `verifiedBy` y `verifiedAt`.
3. Un `contentHash` válido con `verification.status = 'unverified'` es **válido** como unidad y **no** es conocimiento verificado (`isVerified` devuelve `false`).
4. Una `interpretation` no puede usarse como evidencia de sí misma; si se cita, se cita la fuente original.
5. Una unidad superseded debe cerrar su intervalo (`validTo`); sin eso, el grafo es inválido.

---

## Consecuencias

- El contrato `KnowledgeUnit` cambia respecto de P0: se añade `epistemic` y `contractsVersion`. La línea base P0 se regeneró (los digests cambian por diseño; ver `P1-EXTRACTION-RESULTS.md`).
- Los informes y la UI deben mostrar **verificación**, no solo confianza. Un panel que pinte «confirmado» sin decir «verificado por quién» reproduce el error que este ADR evita.
- El export a W3C PROV-O sigue siendo una proyección: `wasAttributedTo` cubre autoría, `qualifiedInfluence` puede colgar la verificación.
- El anclaje en Celo, si se habilita, ancla el hash raíz de la cadena de auditoría: prueba integridad de la secuencia de acciones, no veracidad del conocimiento.

## Alternativas rechazadas

| Alternativa | Por qué se rechaza |
|---|---|
| Un solo campo `trust` | Mezcla confianza subjetiva con verificación objetiva; imposible auditar |
| Tratar el hash como prueba de verdad | Confunde integridad con veracidad; es el error que el ADR corrige |
| Cinco tipos cerrados sin verificación | Sin `verifiedBy/verifiedAt` no hay responsable de la verificación |
| Modelo abierto de tipos | Sin vocabulario común no se puede medir ni comparar entre procesos |
