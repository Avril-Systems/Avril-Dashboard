# Cierre de validación B2B y Action Gateway

Fecha de revisión: 8 de diciembre de 2026. Alcance: este checkout local; no se desplegó a producción ni se hicieron escrituras externas.

## Checklist de aceptación

| Criterio | Estado | Evidencia / reproducción |
|---|---|---|
| README explica contrato B2B, inputs, clasificación, adaptadores, dependencias y outputs JSON/CSV | PASS | [README](../README.md#arnés-b2b-y-runs) y [runbook de actividades](./SWARMY_ACTIVITIES.md). |
| `b2b_intake_original`: fixture sintética conocida produce clasificación, faltantes y borradores no enviados | PASS | Ejecución real del adaptador del Dashboard en modo `reglas`: 10 solicitudes, 4 `listo_para_validar`, 4 `faltan_datos`, 1 `fuera_de_alcance`, 1 `duplicado`; `draftsNotSent: true`; CSV con encabezado y 10 filas. S03 produjo los faltantes `nombre`, `empresa`, `ubicacion`, `metros`, `frecuencia` y sus cinco preguntas. Las 24 pruebas unitarias Python también pasan. La corrida local no creó un Run Convex. |
| `account_qualification`: target público autorizado devuelve señales/razones | PASS parcial (adaptador directo) | El 8 dic 2026, GET a `https://avril.systems/` respondió HTTP 200. Resultado del adaptador: título “Avril Systems”, descripción, Next.js, canal de contacto, 249 palabras, score 2/10 (“bajo”), razones “Canal de contacto o formulario” y “Jerarquía H1 clara”. Reproducir con el comando de abajo. Es un sitio público del proyecto; la petición fue solo de lectura. |
| `account_qualification`: estado/resultado en Runs; error controlado con target inválido | PASS local / BLOQUEADO en Runs | La validación real del input `localhost` devuelve `HarnessInputError: No se permiten hosts privados ni localhost`; la ruta lo convierte a HTTP 400 `BAD_INPUT` antes de encolar o hacer GET. No hay variables Convex/Swarmy disponibles ni identidad de operador configurada en este proceso, por lo que no se pudo comprobar una ejecución visible en Runs. El adaptador directo de URL no crea Runs. Para completar: configurar en el entorno dev `CONVEX_URL` (o `NEXT_PUBLIC_CONVEX_URL`), `CONVEX_SERVER_SECRET`, `SWARMY_TENANT_ID`, `SWARMY_WORKSPACE_ID`, arrancar worker B2B; configurar la conexión de la ruta (`SWARMY_CONVEX_URL`/`SWARMY_CONVEX_SERVER_SECRET`, o los fallbacks Convex) y autenticar un operador mediante sesión autorizada o `DASHBOARD_APP_TOKEN`. Usar solo el dev autorizado y una ejecución aprobada. |
| Action Gateway: inventario y contrato al Dashboard, identidad, OAuth, scopes, aprobaciones; sin duplicar gateway | PASS (inventario/diseño + candidato local); BLOQUEADO en invocación conectada | [Inventario y contrato](#action-gateway-e-integración-de-extensiones). El checkout actual no contiene el dispatcher de extensiones; la referencia local `feat/swarmy-s01` (`08c6769`, con hardening `f85c03b`) sí contiene una implementación candidata que reutiliza `sharedMcpToolExecutor` para You.com Free. Falta integrarla/aprobarla y validarla en dev con identidad y permisos reales. OAuth/vault para otros proveedores no existe aún. |
| Invocación autorizada de solo lectura por gateway/extensión y rechazo sin permiso | PASS simulado / BLOQUEADO conectado | `node --test script/s01-youcom-agent-cycle-tests.mjs` pasa 14/14: simula la lectura `you_search` y rechaza extensión deshabilitada, `allowedTools` vacío, tool desconocida y argumentos inválidos antes del transporte. En el worktree candidato, `node script/demo/swarmy-s01-chat-youcom-dryrun.mjs` pasa chat→`invoke_extension`→respuesta→Runs con `isMock: true`, 1 llamada MCP simulada y 0 llamadas externas/escrituras Convex. Las pruebas no comprueban identidad real ni permisos de un deployment conectado. Requisito para PASS real: runtime registrado, extensión read-only asignada/habilitada, usuario de prueba autorizado y Runs dev conectados. |
| Trello (opcional): comprobar disponibilidad y, si hace falta, crear MCP mínimo | NO DISPONIBLE / NO IMPLEMENTADO (opcional) | No hay tool Trello en el catálogo local `src/modules/agents/toolCatalog.ts`, adaptadores registrados ni en el catálogo de extensiones de la referencia candidata `feat/swarmy-s01`. No se construyó un segundo gateway ni se hicieron llamadas a Trello. |

## Arnés B2B: contrato y reproducción

Actividad original: `b2b_intake_original`, registrada en `convex/lib/harnessActivities.ts` y ejecutada por `script/harness-original-adapters.mjs` invocando el código vendorizado `harness/original/b2b/run.py`. No reimplementa el arnés. El modo `reglas` es local y no necesita llaves; el modo `modelo` requiere `ANTHROPIC_API_KEY` autorizado y puede generar llamadas con costo, por lo que no se usó.

Input opcional: `solicitudes` (arreglo JSON sintético de máximo 20 elementos, cada uno con `id` y `mensaje`, más `remitente` opcional), `sector` (objeto JSON), `modo` (`reglas` o `modelo`). Sin input usa los 10 ejemplos ficticios y `config/sector.json`. Clasifica servicio/categoría, datos, banderas de urgencia/precio, duplicados y estado; calcula campos faltantes y preguntas; crea un borrador en español. No envía mensajes. El adaptador produce `summary`, `items` completos y CSV; el runner original guarda `leads.json` y `leads.csv` en su carpeta de salida temporal. En Runs, el worker persiste el objeto de resultado de la actividad.

Comandos reproducibles desde la raíz:

```powershell
# Apunta al python.exe ejecutable instalado en este equipo
$env:HARNESS_PYTHON = '<ruta a python.exe>'
node --input-type=module -e "import { runOriginalB2B } from './script/harness-original-adapters.mjs'; const r=await runOriginalB2B({modo:'reglas'},{log:()=>{}}); console.log(JSON.stringify({summary:r.summary, first:r.items[0], missing:r.items.find(x=>x.estado==='faltan_datos')?.faltantes, draftsSent:r.items.some(x=>x.enviado!==false)}));"

# Contrato de inputs, incluyendo URL inválida y targets privados
npm run harness:check

# Pruebas Python del arnés original: ejecutar desde su carpeta
Set-Location harness/original/b2b
& $env:HARNESS_PYTHON -m unittest discover -s tests -v
```

Para demostrar Runs: abrir `/agents/swarmy`, elegir B2B → Captación B2B original, usar modo `reglas` y fixture predeterminada, asignar con worker B2B activo y abrir el run para comprobar estado y resultado. Para calificación, usar exclusivamente un dominio público autorizado; asignar `account_qualification` con `https://avril.systems` y comprobar el evento/resultados en el mismo run. Un input inválido como `localhost` debe rechazarse en la validación, antes de cualquier GET.

## Action Gateway e integración de extensiones

### Inventario comprobado en este checkout

- `src/lib/mcpClient.ts`, `src/lib/sharedMcpExecutor.ts` y `src/lib/sharedMcpToolExecutor.ts` son el cliente/adaptador MCP y ejecutor común disponibles en esta rama. El ejecutor documentado admite You.com Free en endpoint fijo, herramientas acotadas y sin API key; no es un gateway de credenciales general.
- `src/modules/agents/toolCatalog.ts` describe herramientas internas del agente (lecturas y escrituras con propuesta/confirmación), no el catálogo MCP de extensiones.
- Este checkout (`feat/s01-mcp`) no contiene las rutas/runtime de Extensions. Sí encontré una implementación candidata en la referencia local `feat/swarmy-s01` (`08c6769`): GET catálogo, POST toggle, POST invoke, integración con chat y persistencia/autorización en Convex. `registerSharedMcpExecutor` conecta You.com Free al `sharedMcpToolExecutor`; `you_search` se traduce a `you-search`. La rama también registra `list_extensions`/`invoke_extension` en el protocolo del agente.
- Esa rama candidata tiene una prueba `s01-extensions-check.mjs` que propone seed/toggle/invoke y cambios persistidos en Convex; no la ejecuté porque requiere despliegue Convex de prueba y escribe catálogo/eventos. No hay credenciales ni identidad de operador configuradas aquí. La existencia de la rama no significa que esté integrada en este checkout ni desplegada.
- La candidata valida asignación, workspace, tool permitida, permiso de lectura/escritura y aprobación humana en el backend. Su hardening `f85c03b` rechaza credenciales para You.com Free y quita el fallback MCP alternativo para ese endpoint. Aún conserva resolución de `credentialRef` desde variables de entorno para otros proveedores: no hay flujo OAuth delegado ni vault por usuario/workspace. Tampoco se ha probado una identidad sin permiso en un entorno conectado.
- You.com Free no requiere OAuth; el plugin convencional de You.com había respondido 401. No se debe inferir que identidad de agente equivale a consentimiento del usuario de un proveedor.

### Contrato de conexión propuesto (reutiliza el runtime/gateway existente)

1. **Descubrimiento:** el runtime existente lista extensiones permitidas para el agente/tenant; devuelve solo metadatos no secretos, tools, `inputSchema`, `readOnlyHint`, `assigned`, `enabled` y permisos. No aceptar endpoints arbitrarios aportados por el modelo. El esquema descubierto se valida y se conserva junto con versión/hash.
2. **Invocación:** el chat produce `{extensionId, toolId, arguments, runId, requestId}`. El backend vuelve a comprobar asignación, habilitación, identidad, scopes y allowlist inmediatamente antes de llamar al ejecutor compartido. Mapea ID local al nombre remoto; valida argumentos con JSON Schema; usa el registro del gateway actual y adjunta resultado/error al mismo `runId`. No crear un segundo gateway ni ruta MCP paralela.
3. **Identidad:** derivar usuario, tenant, workspace y agente de la sesión verificada server-side. Nunca confiar en esos campos si vienen solo en argumentos del modelo. Verificar que el solicitante puede acceder a la conexión OAuth del usuario/workspace asociado.
4. **OAuth:** Authorization Code en servidor, `state` aleatorio de un uso y ligado a sesión, callback HTTPS exacto, verificar scopes realmente concedidos, tokens cifrados en vault por conexión, access token efímero, renovación/revocación y secretos fuera de UI, chat, eventos y logs. La referencia opaca a credenciales no autoriza por sí misma a leerlas. You.com Free debe rechazar referencias/API keys.
5. **Scopes y permisos:** pedir únicamente scopes read-only requeridos por la operación; bloquear si el proveedor exige scopes de escritura para una lectura. Aplicar política en backend además de la UI. Tool sin esquema seguro, tool desconocida/no anunciada, extensión deshabilitada, permiso ausente o credencial incompatible: rechazo cerrado antes de red y evento `BLOCKED` sanitizado.
6. **Aprobaciones:** lecturas expresamente permitidas pueden ejecutarse sin aprobación adicional; escrituras, publicación, mensajes o cambios remotos requieren propuesta visible y confirmación explícita inmediatamente antes de ejecutar. Nunca tratar “extensión habilitada” como aprobación de una acción concreta.
7. **Runs/auditoría:** registrar `runId`, `requestId`, ID de extensión/tool, estado, HTTP/RPC y hash de respuesta cuando corresponda; no registrar argumentos sensibles, cabeceras, tokens o contenido privado completo. Rechazos usan código estable y estado `BLOCKED`; errores reales `FAILED`; éxito `COMPLETED` solo tras respuesta real persistida. Mantener el contrato de eventos del runtime existente.

### Bloqueo concreto para terminar la integración

Para probar la candidata se requiere confirmar que `feat/swarmy-s01` (incluido `f85c03b`) es la rama aprobada para integrar, disponer de las pautas Convex requeridas por `AGENTS.md` —`convex/_generated/ai/guidelines.md` falta en este checkout— y un entorno dev autorizado con credenciales, worker/servicio Convex y una identidad de operador. La prueba `s01-extensions-check.mjs` modifica extensiones/eventos de ese entorno; no ejecutarla hasta apuntar a un deployment de prueba autorizado. Después se puede usar `ext-ivan-fs` / `fs_list` dentro del sandbox de archivos para validar lectura, y repetir tras deshabilitarla para comprobar rechazo. OAuth sigue siendo trabajo separado para conectores que lo requieran; You.com Free no lo necesita.

## Evidencia de esta sesión

- PASS: `node --test script/harness-activities-check.mjs` — 13/13; incluye catálogo↔adaptadores, normalización B2B y rechazo de destinos privados.
- PASS (8 dic 2026): adaptador `runOriginalB2B` con Python 3.14.3 en modo `reglas` — 10/4/4/1/1; S03 con cinco campos faltantes y preguntas; JSON+CSV; ningún borrador enviado.
- PASS (8 dic 2026): `python -m unittest discover -s tests -v` desde `harness/original/b2b` — 24/24.
- PASS: `account_qualification` directo a `https://avril.systems` — HTTP 200, 1 objetivo alcanzable, score 2, razones y señales descritas arriba. No genera registro en Runs.
- El checkout no expuso variables `CONVEX_*` ni `SWARMY_*`; no se conectó a una instancia Convex/Runs.
- PASS local: input `localhost` para `account_qualification` se rechaza como `BAD_INPUT` HTTP 400 antes de asignación/fetch. No crea un `failed` Run porque el rechazo ocurre en la validación previa a la cola.
- Revisión read-only de refs locales S01: `feat/swarmy-s01` (`08c6769`) contiene una integración candidata y `f85c03b` aporta hardening del transporte You.com Free. No se ejecutó el script de integración porque escribe en Convex.
- PASS simulado (checkout actual): `node --test script/s01-youcom-agent-cycle-tests.mjs` — 14/14; éxito simulado de lectura y rechazo de disabled/unauthorized antes del transporte.
- PASS simulado (worktree candidato `feat/swarmy-s01`): `node script/demo/swarmy-s01-chat-youcom-dryrun.mjs` — `isMock: true`, dos turnos de inferencia, una llamada MCP simulada.
- PASS simulado (worktree candidato): `node --test script/swarmy-extensions-youcom-tests.mjs` — 4/4; rechaza credenciales en You.com Free, falla cerrado sin ejecutor compartido y registra rate-limit como fallo.
- No se modificó código Convex. `convex/_generated/ai/guidelines.md`, obligatorio según `AGENTS.md`, no existe en este checkout.
