# Contrato B2B y de integración de Extensions

Fecha: 9 de diciembre de 2026.

Estado de las pruebas: ver `B2B_ACTION_GATEWAY_CLOSEOUT.md` y `S01-EXTENSIONS-CLOSEOUT.md`.

## Arnés B2B: contrato y reproducción

Actividad original: `b2b_intake_original`, registrada en `convex/lib/harnessActivities.ts` y ejecutada por `script/harness-original-adapters.mjs` invocando el código vendorizado `harness/original/b2b/run.py`. No reimplementa el arnés. El modo `reglas` es local y no necesita llaves; el modo `modelo` requiere `ANTHROPIC_API_KEY` autorizado y puede generar llamadas con costo, por lo que no se usó.

Input opcional: `solicitudes` (arreglo JSON sintético de máximo 20 elementos, cada uno con `id` y `mensaje`, más `remitente` opcional), `sector` (objeto JSON), `modo` (`reglas` o `modelo`). Sin input usa los 10 ejemplos ficticios y `config/sector.json`. Clasifica servicio/categoría, datos, banderas de urgencia/precio, duplicados y estado; calcula campos faltantes y preguntas; crea un borrador en español. No envía mensajes. El adaptador produce `summary`, `items` completos y CSV; el runner original guarda `leads.json` y `leads.csv` en su carpeta de salida temporal. En Runs, el worker persiste el objeto de resultado de la actividad.

Comandos reproducibles desde la raíz:

```powershell
# Cuando Python esté instalado y ejecutable por el worker
$env:HARNESS_PYTHON = (Get-Command python).Source
node --input-type=module -e "import { runOriginalB2B } from './script/harness-original-adapters.mjs'; const r=await runOriginalB2B({modo:'reglas'},{log:()=>{}}); console.log(JSON.stringify({summary:r.summary, first:r.items[0], missing:r.items.find(x=>x.estado==='faltan_datos')?.faltantes, draftsSent:r.items.some(x=>x.enviado!==false)}));"

# Contrato de inputs, incluyendo URL inválida y targets privados
npm run harness:check

# Pruebas Python del arnés original (si Python está disponible)
python -m unittest discover -s harness/original/b2b/tests -v
```

Para demostrar Runs: abrir `/agents/swarmy`, elegir B2B → Captación B2B original, usar modo `reglas` y fixture predeterminada, asignar con worker B2B activo y abrir el run para comprobar estado y resultado. Para calificación, usar exclusivamente un dominio público autorizado; asignar `account_qualification` con `https://avril.systems` y comprobar el evento/resultados en el mismo run. Un input inválido como `localhost` debe rechazarse en la validación, antes de cualquier GET.

## Action Gateway e integración de extensiones

### Inventario comprobado

- `src/lib/mcpClient.ts`, `src/lib/sharedMcpExecutor.ts` y `src/lib/sharedMcpToolExecutor.ts` son el cliente/adaptador MCP y ejecutor común disponibles en esta rama. El ejecutor documentado admite You.com Free en endpoint fijo, herramientas acotadas y sin API key; no es un gateway de credenciales general.
- `src/modules/agents/toolCatalog.ts` describe herramientas internas del agente (lecturas y escrituras con propuesta/confirmación), no el catálogo MCP de extensiones.
- Inventario al 8 dic 2026 sobre `feat/s01-mcp`; el código de Extensions vive en `feat/swarmy-s01`.
- No se encontró OAuth conectado ni un almacén de tokens delegado en esta rama. You.com Free no usa OAuth; el plugin convencional de You.com había respondido 401. No se debe inferir que identidad de agente equivale a consentimiento del usuario de un proveedor.

### Contrato de conexión propuesto (reutiliza el runtime/gateway existente)

1. **Descubrimiento:** el runtime existente lista extensiones permitidas para el agente/tenant; devuelve solo metadatos no secretos, tools, `inputSchema`, `readOnlyHint`, `assigned`, `enabled` y permisos. No aceptar endpoints arbitrarios aportados por el modelo. El esquema descubierto se valida y se conserva junto con versión/hash.
2. **Invocación:** el chat produce `{extensionId, toolId, arguments, runId, requestId}`. El backend vuelve a comprobar asignación, habilitación, identidad, scopes y allowlist inmediatamente antes de llamar al ejecutor compartido. Mapea ID local al nombre remoto; valida argumentos con JSON Schema; usa el registro del gateway actual y adjunta resultado/error al mismo `runId`. No crear un segundo gateway ni ruta MCP paralela.
3. **Identidad:** derivar usuario, tenant, workspace y agente de la sesión verificada server-side. Nunca confiar en esos campos si vienen solo en argumentos del modelo. Verificar que el solicitante puede acceder a la conexión OAuth del usuario/workspace asociado.
4. **OAuth:** Authorization Code en servidor, `state` aleatorio de un uso y ligado a sesión, callback HTTPS exacto, verificar scopes realmente concedidos, tokens cifrados en vault por conexión, access token efímero, renovación/revocación y secretos fuera de UI, chat, eventos y logs. La referencia opaca a credenciales no autoriza por sí misma a leerlas. You.com Free debe rechazar referencias/API keys.
5. **Scopes y permisos:** pedir únicamente scopes read-only requeridos por la operación; bloquear si el proveedor exige scopes de escritura para una lectura. Aplicar política en backend además de la UI. Tool sin esquema seguro, tool desconocida/no anunciada, extensión deshabilitada, permiso ausente o credencial incompatible: rechazo cerrado antes de red y evento `BLOCKED` sanitizado.
6. **Aprobaciones:** lecturas expresamente permitidas pueden ejecutarse sin aprobación adicional; escrituras, publicación, mensajes o cambios remotos requieren propuesta visible y confirmación explícita inmediatamente antes de ejecutar. Nunca tratar “extensión habilitada” como aprobación de una acción concreta.
7. **Runs/auditoría:** registrar `runId`, `requestId`, ID de extensión/tool, estado, HTTP/RPC y hash de respuesta cuando corresponda; no registrar argumentos sensibles, cabeceras, tokens o contenido privado completo. Rechazos usan código estable y estado `BLOCKED`; errores reales `FAILED`; éxito `COMPLETED` solo tras respuesta real persistida. Mantener el contrato de eventos del runtime existente.
