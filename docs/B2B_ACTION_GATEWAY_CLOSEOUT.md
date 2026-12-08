# Cierre de validación B2B y Action Gateway

Fecha de revisión: 8 de diciembre de 2026. Alcance: este checkout local; no se desplegó a producción ni se hicieron escrituras externas.

## Checklist de aceptación

| Criterio | Estado | Evidencia / reproducción |
|---|---|---|
| README explica contrato B2B, inputs, clasificación, adaptadores, dependencias y outputs JSON/CSV | PASS | [README](../README.md#arnés-b2b-y-runs) y [runbook de actividades](./SWARMY_ACTIVITIES.md). |
| `b2b_intake_original`: fixture sintética conocida produce clasificación, faltantes y borradores no enviados | BLOQUEADO en esta sesión | La fixture son los 10 casos ficticios de `harness/original/b2b/data/solicitudes.json`; el contrato y los conteos previamente observados (10; 4 listas, 4 incompletas, 1 fuera de alcance, 1 duplicada; `draftsNotSent: true`) constan en [SWARMY_ACTIVITIES](./SWARMY_ACTIVITIES.md#7-evidencia-de-ejecución-real-entorno-dev). La reejecución local del adaptador falló antes de iniciar Python: Windows devolvió `spawn python EACCES`; `python`, `python3` y `py` apuntan a alias de WindowsApps que el entorno no puede ejecutar. No se afirma una nueva corrida ni un nuevo resultado de Runs. |
| `account_qualification`: target público autorizado devuelve señales/razones | PASS parcial (adaptador directo) | El 8 dic 2026, GET a `https://avril.systems/` respondió HTTP 200. Resultado del adaptador: título “Avril Systems”, descripción, Next.js, canal de contacto, 249 palabras, score 2/10 (“bajo”), razones “Canal de contacto o formulario” y “Jerarquía H1 clara”. Reproducir con el comando de abajo. Es un sitio público del proyecto; la petición fue solo de lectura. |
| `account_qualification`: estado y resultado reales en Runs; error controlado con target inválido | BLOQUEADO | No hay variables de entorno `CONVEX_*`/`SWARMY_*` disponibles en este proceso y no se pudo invocar el endpoint autenticado de asignación/consultar Runs. El adaptador directo no crea Runs. La validación local sí rechaza targets inválidos antes de la petición: `npm run harness:check` cubre localhost y direcciones privadas; no equivale a una actividad `failed` visible en Runs. Requisito: entorno dev autorizado, worker y conexión Convex disponibles, y permiso para crear una ejecución de prueba. |
| Action Gateway: inventario y contrato al Dashboard, identidad, OAuth, scopes, aprobaciones; sin duplicar gateway | PASS (diseño documentado); ejecución integrada BLOQUEADA | [Inventario y contrato](#action-gateway-e-integración-de-extensiones). Este checkout contiene cliente MCP compartido y ejecutor restringido para You.com Free, pero no el dispatcher/registro de extensiones en el runtime del Dashboard. La nota previa [S01 handoff](./Specs/AVRIL-SWARMY-S01-MCP-HANDOFF.md) describe las discrepancias observadas en referencias de backend/dashboard. |
| Invocación autorizada de solo lectura por gateway/extensión y rechazo sin permiso | BLOQUEADO | Las pruebas locales MCP usan fetch simulado; no prueban una llamada conectada desde Dashboard ni un rechazo de permisos en un servicio activo. Requisito: runtime con registro común, extensión asignada y habilitada a un agente de prueba, tool read-only autorizada, identidad de prueba y Runs conectados. No hay credenciales de prueba en este entorno. |
| Trello (opcional): comprobar disponibilidad y, si hace falta, crear MCP mínimo | NO EJECUTADO (opcional) | No hay tool Trello en el catálogo local `src/modules/agents/toolCatalog.ts` ni un adaptador Trello registrado en `script/harness-activity-adapters.mjs`. No se construyó un segundo gateway ni se hicieron llamadas a Trello. |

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

### Inventario comprobado en este checkout

- `src/lib/mcpClient.ts`, `src/lib/sharedMcpExecutor.ts` y `src/lib/sharedMcpToolExecutor.ts` son el cliente/adaptador MCP y ejecutor común disponibles en esta rama. El ejecutor documentado admite You.com Free en endpoint fijo, herramientas acotadas y sin API key; no es un gateway de credenciales general.
- `src/modules/agents/toolCatalog.ts` describe herramientas internas del agente (lecturas y escrituras con propuesta/confirmación), no el catálogo MCP de extensiones.
- La evidencia de S01 reporta que la referencia backend tenía `registerSharedMcpExecutor`, `invoke_extension`, autorización server-side y persistencia de eventos; la referencia revisada no registraba el ejecutor compartido y el checkout no muestra un flujo de UI para descubrir/asignar extensiones. Las referencias locales podían estar desactualizadas: es necesario comparar con la rama/backend actualmente integrado antes de declarar capacidades vigentes.
- No se encontró OAuth conectado ni un almacén de tokens delegado en esta rama. You.com Free no usa OAuth; el plugin convencional de You.com había respondido 401. No se debe inferir que identidad de agente equivale a consentimiento del usuario de un proveedor.

### Contrato de conexión propuesto (reutiliza el runtime/gateway existente)

1. **Descubrimiento:** el runtime existente lista extensiones permitidas para el agente/tenant; devuelve solo metadatos no secretos, tools, `inputSchema`, `readOnlyHint`, `assigned`, `enabled` y permisos. No aceptar endpoints arbitrarios aportados por el modelo. El esquema descubierto se valida y se conserva junto con versión/hash.
2. **Invocación:** el chat produce `{extensionId, toolId, arguments, runId, requestId}`. El backend vuelve a comprobar asignación, habilitación, identidad, scopes y allowlist inmediatamente antes de llamar al ejecutor compartido. Mapea ID local al nombre remoto; valida argumentos con JSON Schema; usa el registro del gateway actual y adjunta resultado/error al mismo `runId`. No crear un segundo gateway ni ruta MCP paralela.
3. **Identidad:** derivar usuario, tenant, workspace y agente de la sesión verificada server-side. Nunca confiar en esos campos si vienen solo en argumentos del modelo. Verificar que el solicitante puede acceder a la conexión OAuth del usuario/workspace asociado.
4. **OAuth:** Authorization Code en servidor, `state` aleatorio de un uso y ligado a sesión, callback HTTPS exacto, verificar scopes realmente concedidos, tokens cifrados en vault por conexión, access token efímero, renovación/revocación y secretos fuera de UI, chat, eventos y logs. La referencia opaca a credenciales no autoriza por sí misma a leerlas. You.com Free debe rechazar referencias/API keys.
5. **Scopes y permisos:** pedir únicamente scopes read-only requeridos por la operación; bloquear si el proveedor exige scopes de escritura para una lectura. Aplicar política en backend además de la UI. Tool sin esquema seguro, tool desconocida/no anunciada, extensión deshabilitada, permiso ausente o credencial incompatible: rechazo cerrado antes de red y evento `BLOCKED` sanitizado.
6. **Aprobaciones:** lecturas expresamente permitidas pueden ejecutarse sin aprobación adicional; escrituras, publicación, mensajes o cambios remotos requieren propuesta visible y confirmación explícita inmediatamente antes de ejecutar. Nunca tratar “extensión habilitada” como aprobación de una acción concreta.
7. **Runs/auditoría:** registrar `runId`, `requestId`, ID de extensión/tool, estado, HTTP/RPC y hash de respuesta cuando corresponda; no registrar argumentos sensibles, cabeceras, tokens o contenido privado completo. Rechazos usan código estable y estado `BLOCKED`; errores reales `FAILED`; éxito `COMPLETED` solo tras respuesta real persistida. Mantener el contrato de eventos del runtime existente.

### Bloqueo concreto para terminar la integración

Se requiere la versión vigente del runtime Action Gateway y la rama Dashboard que incorporan Extensions: punto de registro del ejecutor, contrato actual de `invoke_extension`, API de descubrimiento/asignación, esquema de identidad de sesión y evento Runs aceptado. La nota S01 de este repo aporta una revisión histórica, no acredita que esos cambios estén presentes hoy. También hace falta un entorno dev autorizado con conexión de prueba y una identidad/extensión read-only asignada para probar éxito y rechazo. No se usó OAuth ni se llamó a un servicio MCP remoto en esta comprobación.

## Evidencia de esta sesión

- PASS: `node --test script/harness-activities-check.mjs` — 13/13; incluye catálogo↔adaptadores, normalización B2B y rechazo de destinos privados.
- PASS: `account_qualification` directo a `https://avril.systems` — HTTP 200, 1 objetivo alcanzable, score 2, razones y señales descritas arriba. No genera registro en Runs.
- BLOQUEADO: `runOriginalB2B` — Python child process inaccesible (`spawn python EACCES`). `python`, `python3` y `py` resuelven a alias de WindowsApps bloqueados en este entorno.
- BLOQUEADO: `python -m unittest ...` — el sistema no permite ejecutar `python.exe`.
- El checkout no expuso variables `CONVEX_*` ni `SWARMY_*`; no se conectó a una instancia Convex/Runs.
- No se modificó código Convex. `convex/_generated/ai/guidelines.md`, obligatorio según `AGENTS.md`, no existe en este checkout.
