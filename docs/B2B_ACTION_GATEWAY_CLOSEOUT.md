# Cierre B2B y Action Gateway

**Autoría:** Valeria Ramírez — rama `feat/s01-mcp` (commits `44588c3`, `65e52bc`,
`fd90fc4`, `2ea5a79`, `d177db5`, `5410dcf`, `78694e9`, `e1850df`, `6478a03`), PR #6.
**Consolidado en `main`:** 2026-12-13 @ `92cc051`.

> **Alcance de este documento.** Recoge la parte vigente del cierre de B2B y del contrato
> de Action Gateway. La capa de Extensions de la rama original se escribió contra
> `/api/orchestration/swarmy/extensions/*`, rutas que **no existen** en `main`; aquí se
> reescriben contra el modelo canónico (`convex/extensions.ts` +
> `/api/orchestration/extensions/*`). La evidencia de ejecución es **histórica** (diciembre
> de 2026, entorno de staging) y no se repitió en esta consolidación.

---

## 1. Arnés B2B: contrato y reproducción

La actividad `b2b_intake_original` está registrada en `convex/lib/harnessActivities.ts` y
`script/harness-original-adapters.mjs` invoca el código original
`harness/original/b2b/run.py`, sin reimplementarlo. El modo `reglas` usa fixtures y
funciona localmente sin claves; el modo `modelo` requiere `ANTHROPIC_API_KEY` autorizada,
puede generar llamadas con costo y no se usó.

**Entradas (opcionales, `src/lib/harnessInput.ts`):**

| Campo | Tipo | Límite | Validación |
|---|---|---|---|
| `solicitudes` | arreglo JSON (o un objeto) | máx. 20 elementos | cada elemento debe ser objeto con `mensaje` string; `id` y remitente son opcionales |
| `sector` | objeto JSON | 30 000 caracteres | debe ser objeto, no arreglo |
| `modo` | `"reglas"` \| `"modelo"` | — | por defecto `"reglas"` |

Sin input se usan diez ejemplos sintéticos y `config/sector.json`. El arnés clasifica
servicio/categoría, calcula campos faltantes y preguntas, produce un borrador en español y
resultados JSON/CSV. **No envía comunicaciones**: `enviado` queda siempre en `false`.

**Comandos reproducibles desde la raíz del repositorio:**

```bash
# Fixture sintética del adaptador, sin red
node --input-type=module -e "import { runOriginalB2B } from './script/harness-original-adapters.mjs'; const r=await runOriginalB2B({modo:'reglas'},{log:()=>{}}); console.log(JSON.stringify({summary:r.summary, first:r.items[0], draftsSent:r.items.some(x=>x.enviado!==false)}));"

# Contrato de inputs (localhost debe rechazarse antes de hacer GET)
npm run harness:check

# Pruebas del arnés original (requiere Python)
python -m unittest discover -s harness/original/b2b/tests -v
```

Para comprobar Runs: abrir `/agents/swarmy`, elegir B2B → Captación B2B original, usar modo
`reglas` y la fixture predeterminada, asignar con el worker B2B autorizado y revisar estado
y resultado del Run. Para `account_qualification`, usar únicamente un target público
autorizado; `localhost` debe rechazarse antes de encolar o hacer GET.

---

## 2. Matriz B2B (evidencia histórica, diciembre 2026)

| Criterio | Estado reportado | Evidencia | Reproducción / límite |
|---|---|---|---|
| README versionado: contrato, inputs, clasificación, adaptadores, dependencias y JSON/CSV | PASS documental | `harness/original/b2b/README.md`, `docs/SWARMY_ACTIVITIES.md` | Seguir los comandos de la sección 1. |
| `b2b_intake_original`: fixture sintética, clasificación, campos faltantes y borradores no enviados | PASS con datos sintéticos | Runs `run_b2b_mwwsphi2_8gq3fe` (API) y `run_b2b_mwwssmw0_ztma4q` (Dashboard): 10 solicitudes → 4 listas, 4 con faltantes, 1 fuera de alcance y 1 duplicada; `draftsNotSent: true`; 24 pruebas Python PASS. | Modo `reglas` con la fixture predeterminada; revisar JSON/CSV y `enviado=false`. |
| `account_qualification`: Run real autorizado y rechazo de `localhost` | PASS | Run `run_b2b_mxgby3et_lnmj67`: `completed`, `isMock=false`, HTTP 200, score 2/10. El target `localhost` respondió HTTP 400 `BAD_INPUT` antes de encolar. | Target público autorizado; `localhost` solo para comprobar el rechazo previo. |

**Límites:** el worker B2B en modo `reglas` usa fixtures sintéticos y mantiene
`enviado: false`; no se usó modo modelo ni se enviaron comunicaciones. Las evidencias
anteriores son de un entorno de staging concreto y no se re-ejecutaron.

---

## 3. Extensions en `main`: rutas y flujo real

La rama original documentaba `GET/POST /api/orchestration/swarmy/extensions` y
`/invoke`. En `main` el modelo es otro y conviene no confundirlos.

| Capacidad | Ruta / mecanismo en `main` |
|---|---|
| Listar capacidades de un agente y su asignación | `GET /api/orchestration/extensions?sessionId=<id>&agentKey=<key>` |
| Descubrir tools de un MCP y registrarlas | `POST /api/orchestration/extensions/discover` |
| Habilitar/deshabilitar una asignación | `POST /api/orchestration/extensions/toggle` |
| Ver ejecuciones de capacidades | `GET /api/orchestration/extensions/runs` |
| Invocar una tool | **No hay ruta `/invoke`.** La invocación pasa por el agente: tool `invoke_extension` → `enqueueExtensionInvocationServer` → actividad `extension_invoke` en `harnessActivities` → worker → `resolveExtensionInvocationServer` |

Reglas del modelo canónico:

- El aislamiento es `(organizationId, sessionId, agentKey)`.
- El actor sale de la cookie de wallet firmada; el navegador no envía tokens.
- `credentialRef` es el **nombre** de una variable de entorno, nunca el valor.
- Las tools `write` requieren aprobación humana explícita; el encolado de escrituras está
  deshabilitado en el bloque actual.
- El endpoint MCP debe ser HTTPS y pasa validación anti-SSRF al conectar.

**Qué se conserva de la evidencia original:** las ejecuciones reales de `you_search`
reportadas (HTTP 200, una con 0 resultados y otra con 3) y los rechazos sin sesión. **Qué no
se puede sostener:** que esa evidencia se produjera a través de las rutas de `main`; se
produjo contra la capa S01 de la rama. Cualquier revalidación debe hacerse con las rutas de
la tabla anterior.

---

## 4. Contrato de integración (siete puntos)

1. **Descubrimiento:** el runtime lista las extensiones permitidas para agente y sesión;
   expone metadatos, schemas, permisos y estado `enabled`/`assigned`, nunca secretos. No
   acepta endpoints arbitrarios propuestos por el modelo.
2. **Invocación:** el agente solicita `{ extensionId, toolId, arguments, runId, requestId }`.
   El servidor revalida asignación, habilitación, herramienta y schema antes de delegar en el
   worker, y asocia el resultado al mismo Run.
3. **Identidad:** usuario, organización, sesión y agente se derivan de la sesión verificada
   server-side; no se confía en valores provistos por el modelo. La conexión del proveedor
   debe pertenecer al actor autorizado.
4. **OAuth:** Authorization Code + PKCE, `state` aleatorio de un solo uso ligado a sesión,
   callback HTTPS exacto, scopes verificados y tokens cifrados en almacén server-side. Las
   credenciales no llegan a UI, chat, Runs ni logs.
5. **Scopes y permisos:** solo los scopes de lectura necesarios; verificar allowlist de
   tools, endpoint y argumentos en backend. Rechazar en cerrado si algo no coincide.
6. **Aprobaciones:** las lecturas autorizadas pueden ejecutarse según la política del agente;
   las escrituras y acciones externas con efecto requieren propuesta visible y aprobación
   explícita inmediatamente antes de ejecutar. Habilitar una extensión no equivale a aprobar
   una acción.
7. **Runs y auditoría:** registrar Run/request IDs, extensión, herramienta, estado, HTTP/RPC
   y hash o conteos cuando corresponda. No persistir credenciales, cabeceras ni contenido
   privado innecesario. Los rechazos quedan `BLOCKED`, los fallos reales `FAILED` y los
   éxitos solo tras persistir la respuesta.

---

## 5. Fuera del alcance de esta consolidación

- **DigitalOcean OAuth / Action Gateway:** reconstruido como integración
  organización→proveedor en la rama `feat/oauth-action-gateway` (2026-12-13), **no mergeada ni
  desplegada**. Decisiones cerradas: la conexión pertenece a la organización (admin conecta,
  operator usa), los tokens se guardan cifrados en Convex y la clave vive solo en el servidor, y
  el resolver de Extensions conserva su contrato. Detalle, contrato oficial verificado, pruebas y
  bloqueos en [`DIGITALOCEAN_OAUTH_ACTION_GATEWAY.md`](./DIGITALOCEAN_OAUTH_ACTION_GATEWAY.md).
  El PR #14 queda como antecedente; su código no se mezcló.
- **Trello:** existe solo como diseño; ver
  [`TRELLO_ACTION_GATEWAY_READ_ONLY.md`](./TRELLO_ACTION_GATEWAY_READ_ONLY.md). No hay código
  versionado de Trello en `main`.
- **Prueba desde Codex:** la invocación directa Codex → DigitalOcean Action Gateway →
  `firecrawl_get_parse_formats` (25 formatos, `succeeded`) demuestra el Gateway, **no** la
  integración con el runtime del Dashboard. No se eleva a PASS de producto.

---

## 6. Autoría y trazabilidad

Documento derivado de `feat/s01-mcp` (PR #6). La consolidación del 2026-12-13 conservó la
matriz B2B, el contrato de siete puntos y las observaciones de bloqueo; corrigió las rutas
de Extensions, eliminó la referencia a documentos no versionados y separó explícitamente lo
histórico de lo vigente. Ver `docs/TEAM_CONTRIBUTIONS.md`.
