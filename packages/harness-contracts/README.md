# @avril/harness-contracts

Contratos de Avril Harness. **Solo tipos, constantes y funciones puras**: sin
I/O, sin red, sin almacenamiento y sin dependencias de host.

## Contenido

| Archivo | Qué define |
|---|---|
| `version.ts` | `CONTRACTS_VERSION` (1.0.0) y política de compatibilidad |
| `scope.ts` | `Scope` (organización/proceso/sesión/agente) y `Actor` |
| `events.ts` | Eventos de traza y `TRACE_VERSION` |
| `context.ts` | Componentes de contexto, suma y porcentajes |
| `usage.ts` | Uso y precio por inferencia |
| `metrics.ts` | Métricas del turno, `TurnStopReason` |
| `provenance.ts` | `KnowledgeUnit` con `epistemic` (5 clases), validación y `isVerified` |
| `audit.ts` | Registro de auditoría metadata-only y proveedores de anclaje |
| `tool.ts` | Forma genérica de una tool (`AgentToolDef<Name>`) |
| `contextSelection.ts` | Interfaz versionada `ContextSelectionProviderV1` (frontera RootRouter) |
| `budget.ts` | Tipos de presupuesto de familia (`enforcement: 'none'`) |

## Regla de versionado

- **MAJOR:** cambia la forma o el significado de un campo existente.
- **MINOR:** añade un campo opcional o un valor de salida.
- **PATCH:** documentación o validación sin cambio de datos.

## Provenance: el hash no es la verdad

`KnowledgeUnit.contentHash` prueba integridad. La veracidad vive en
`epistemic.verification` (estado, método, actor y fecha) y es un acto separado.
Ver `docs/harness-runtime-2.0/adr/0002-provenance-epistemic-model.md`.

## Frontera RootRouter

`ContextSelectionProviderV1` define qué necesita Avril (candidatos, presupuesto,
scope, política) y qué devuelve el proveedor (ids, scores, identidad y
`providerVersion`). **No importa tipos de RootRouter** ni asume su modelo de
datos. Una discrepancia de versión es un error, no una degradación silenciosa.
