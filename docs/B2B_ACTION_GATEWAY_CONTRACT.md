Estado al 11 de diciembre de 2026: consultar la [matriz final B2B / Action Gateway](./B2B_ACTION_GATEWAY_CLOSEOUT.md#matriz-final-de-criterios), fuente única del estado.
# Contrato B2B y Action Gateway

Fecha: 11 de diciembre de 2026.

Estado y evidencia: [cierre B2B, Extensions y Action Gateway](./B2B_ACTION_GATEWAY_CLOSEOUT.md), [cierre de Extensions](./S01-EXTENSIONS-CLOSEOUT.md), [runbook OAuth de DigitalOcean](./DIGITALOCEAN_ACTION_GATEWAY_STAGING_RUNBOOK.md) y [lector Trello](./TRELLO_ACTION_GATEWAY_READ_ONLY.md).

## Arnés B2B: contrato y reproducción

La actividad b2b_intake_original está registrada en convex/lib/harnessActivities.ts; script/harness-original-adapters.mjs invoca el código original harness/original/b2b/run.py, sin reimplementarlo. El modo reglas usa fixtures y funciona localmente sin claves. El modo modelo requiere ANTHROPIC_API_KEY autorizado y puede generar llamadas con costo; no se usó.

Inputs opcionales: solicitudes (arreglo JSON de hasta 20 elementos con id, mensaje y remitente opcional), sector (objeto JSON) y modo (reglas o modelo). Sin input se usan diez ejemplos sintéticos y config/sector.json. El arnés clasifica servicio/categoría, banderas y estado; calcula campos faltantes y preguntas; produce un borrador en español y resultados JSON/CSV. No envía comunicaciones. El runner original genera leads.json y leads.csv en su carpeta de salida temporal; Runs conserva el resultado de actividad.

Comandos reproducibles desde la raíz:

~~~powershell
# Ejecutar la fixture sintética del adaptador local
$env:HARNESS_PYTHON = (Get-Command python).Source
node --input-type=module -e "import { runOriginalB2B } from './script/harness-original-adapters.mjs'; const r=await runOriginalB2B({modo:'reglas'},{log:()=>{}}); console.log(JSON.stringify({summary:r.summary, first:r.items[0], missing:r.items.find(x=>x.estado==='faltan_datos')?.faltantes, draftsSent:r.items.some(x=>x.enviado!==false)}));"

# Validar el contrato de inputs; localhost debe rechazarse antes de hacer GET
npm run harness:check

# Pruebas del arnés original (requiere Python)
python -m unittest discover -s harness/original/b2b/tests -v
~~~

Para comprobar Runs, abrir /agents/swarmy, elegir B2B → Captación B2B original, usar modo reglas y la fixture predeterminada, asignar con el worker B2B autorizado y revisar estado y resultado del Run. Para account_qualification, usar únicamente el target público autorizado documentado en el cierre; localhost debe devolver HTTP 400 antes de encolar o hacer GET. Esas ejecuciones en Dashboard escriben Runs en el entorno seleccionado.

## Action Gateway e integración de extensiones

Inventario. En feat/s01-mcp, src/lib/mcpClient.ts y src/lib/sharedMcpToolExecutor.ts contienen el transporte/ejecutor compartido disponible, históricamente usado por You.com Free. El runtime y las rutas de Extensions viven en feat/swarmy-s01; esta capa gestiona catálogo, asignación y Runs. La invocación directa desde Codex al DigitalOcean Action Gateway/Firecrawl está documentada, pero no demuestra integración del runtime Swarmy. OAuth descrito abajo es diseño local y permanece sin validar en staging.

Contrato de siete puntos.

1. Descubrimiento: el runtime lista extensiones permitidas para agente, tenant y workspace; expone metadatos, schemas, permisos y estado enabled/assigned, nunca secretos. No acepta endpoints arbitrarios del modelo.
2. Invocación: el agente solicita {extensionId, toolId, arguments, runId, requestId}. El servidor vuelve a validar asignación, habilitación, herramienta y schema antes de delegar en el executor compartido; valida el resultado y lo asocia al mismo Run.
3. Identidad: usuario/operador, tenant, workspace y agente se derivan de la sesión verificada server-side y de la autorización del runtime; no se confía en valores provistos por el modelo. La conexión del proveedor debe pertenecer al actor autorizado.
4. OAuth: diseño previsto con Authorization Code + PKCE, state aleatorio, de un solo uso y ligado a sesión, callback HTTPS exacto, scopes concedidos verificados y tokens cifrados en almacén server-side. Credenciales no llegan a UI, chat, Runs ni logs. Este diseño no acredita OAuth real ni consentimiento.
5. Scopes y permisos: solicitar solo los scopes necesarios de lectura; verificar tool allowlist, endpoint y argumentos en backend. Rechazar en cerrado si extensión, herramienta, endpoint, credencial o permiso no coinciden.
6. Aprobaciones: lecturas autorizadas pueden ejecutarse según política del agente. Escrituras y acciones externas con efectos requieren propuesta visible y aprobación explícita inmediatamente antes de ejecutar; habilitar una extensión no equivale a aprobar una acción.
7. Runs y auditoría: registrar Run/request IDs, extensión/herramienta, estado, HTTP/RPC y hash/conteos cuando corresponda. No persistir credenciales, headers ni contenido privado innecesario. Los rechazos quedan como BLOCKED, fallos reales como FAILED y éxitos solo después de respuesta persistida.

La revisión reportada el 9 de diciembre indicó una diferencia aproximada de 170 commits frente a main, capas de Extensions distintas y merge no probado. No se incorpora main por inferencia ni se declara verificada la integración entre ramas. Ver matriz criterio por criterio en el cierre B2B enlazado arriba.
