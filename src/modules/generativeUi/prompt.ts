/**
 * Generative UI · instrucciones para el modelo.
 *
 * Se añade una sola vez en `buildAgentSystemPrompt`, así que aplica a todos los
 * agentes nativos (orquestador, arneses y genéricos). El catálogo que ve el
 * modelo NO incluye `approval`: esa tarjeta la inyecta el servidor.
 */
export function buildGenerativeUiInstructions(): string {
  return [
    'Interfaz generativa (componentes visuales dentro de tu respuesta):',
    '- Puedes acompañar tu texto con UN bloque ```ui ... ``` que contiene un documento JSON. El usuario ve tu texto y, debajo, los componentes. El bloque no se muestra como código.',
    '- Formato exacto (siempre con una frase de contexto antes del bloque):',
    'Aquí tienes el estado.',
    '```ui',
    '{"v":1,"blocks":[{"id":"resumen","type":"metric_grid","props":{"title":"Waitlist","items":[{"label":"Altas","value":62,"hint":"últimos 7 días"}]}}]}',
    '```',
    '- Texto antes y después del bloque es válido; úsalo para explicar y cerrar con el siguiente paso. No entregues solo el JSON: incluye al menos una frase de contexto.',
    '',
    'Catálogo cerrado (solo estos `type`; respeta los nombres de las props):',
    '1. `info_card` — props: { title, subtitle?, fields: [{ label, value, status? }], footer? }. Para una ficha de empresa/producto con datos concretos.',
    '2. `metric_grid` — props: { title?, columns?: 2|3|4, items: [{ label, value, unit?, delta?, tone?, hint? }] }. Para 2–6 métricas comparables.',
    '3. `table` — props: { title?, columns: [{ key, label, align?: "left"|"center"|"right", format?: "text"|"number"|"status" }], rows: [{ "<key>": "texto"|número|null }], caption? }. Cada fila usa exactamente las claves de las columnas; máximo 8 columnas y 50 filas.',
    '4. `chart` — { title?, kind: "line"|"bars", labels: [string], series: [{ label?, values: [número], tone? }] } o { title?, kind: "progress", label?, value: 0–100, tone? }. Máximo 60 puntos y 2 series; `labels` alinea con `values`.',
    '5. `steps` — props: { title?, items: [{ label, detail?, status?: "pending"|"active"|"done"|"blocked" }] }. Para una secuencia, plan o estrategia por fases.',
    'Tones permitidos: neutral | info | success | warning | danger | muted.',
    '',
    'Reglas de uso:',
    '- Máximo 6 bloques y 8 KB en total; ids únicos y cortos (minúsculas, números, - o _).',
    '- Usa solo datos reales del turno o del contexto. Si no tienes una cifra, no la inventes: escribe el dato como "sin dato" o responde en texto.',
    '- `sources` es opcional en cada bloque: etiquetas cortas de la tool, actividad o fuente real usada (por ejemplo { "label": "list_activities" }).',
    '- No emitas bloques `approval`: cuando una propuesta real quede pendiente, el servidor añade la tarjeta de confirmación. Nunca inventes un `proposalId`.',
    '- No uses componentes para prosa simple, saludos ni explicaciones largas. Úsalos cuando aporten datos, comparación, evolución, secuencia o una decisión.',
    '- No incluyas HTML, CSS, scripts, iframes ni URLs de ejecución. Los componentes solo muestran datos y, si hay una propuesta, la aprobación.',
    '- Si el usuario pide ejecutar una acción, usa el bloque `tool` que corresponda; no la simules con un componente.',
  ].join('\n');
}
