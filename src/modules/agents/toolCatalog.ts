/**
 * Catálogo de herramientas del orquestador (S02).
 *
 * `read`: consultan estado real (Swarmy/Convex) y se ejecutan en el turno.
 * `write`: proponen una acción real; el servidor NO las ejecuta en el turno del
 * modelo. Se devuelve una propuesta y solo se ejecutan cuando el operador confirma
 * explícitamente en la UI (POST con `confirmProposalId`).
 * `direct: true`: escrituras de texto (intenciones) que se aplican en el turno,
 * porque el propio mensaje del usuario es la instrucción; no son acciones de negocio.
 *
 * Puro, sin imports de servidor: prompt, validador y UI comparten la definición.
 * Regla: si una tool no tiene ejecutor real, no existe aquí.
 */

export type AgentToolName =
  | 'run_overview'
  | 'list_activities'
  | 'harness_health'
  | 'list_agents'
  | 'get_activity_result'
  | 'assign_activity'
  | 'request_control'
  | 'get_intentions'
  | 'get_my_intention'
  | 'set_strategy'
  | 'set_harness_intention'
  | 'set_my_intention'
  | 'list_extensions'
  | 'list_extension_tools'
  | 'invoke_extension'
  | 'get_company_blueprint'
  | 'save_company_blueprint'
  | 'get_harness_contract'
  | 'consult_agent'
  | 'send_agent_message'
  | 'list_agent_messages'
  | 'request_delegation';

export type AgentToolKind = 'read' | 'write';

export type AgentToolArg = {
  name: string;
  type: 'string' | 'number' | 'object';
  required?: boolean;
  description: string;
};

export type AgentToolDef = {
  name: AgentToolName;
  kind: AgentToolKind;
  /** Escrituras de intención: se aplican en el turno (no requieren confirmación). */
  direct?: boolean;
  description: string;
  args: AgentToolArg[];
};

export const AGENT_TOOLS: AgentToolDef[] = [
  {
    name: 'run_overview',
    kind: 'read',
    description:
      'Resumen real de un run de Swarmy: número de eventos, rango temporal, tipos de evento, errores recientes y actividades asignadas.',
    args: [{ name: 'runId', type: 'string', required: true, description: 'runId del run (p. ej. run_marketing_...).' }],
  },
  {
    name: 'list_activities',
    kind: 'read',
    description:
      'Actividades de los arneses (cola durable de Convex) con su estado real: queued, running, completed, failed, blocked o cancelled.',
    args: [
      { name: 'runId', type: 'string', description: 'Filtra por runId.' },
      { name: 'harnessType', type: 'string', description: 'support | b2b | prospecting | marketing.' },
      { name: 'status', type: 'string', description: 'queued | running | completed | failed | blocked | cancelled.' },
      { name: 'limit', type: 'number', description: '1–50 (default 20).' },
    ],
  },
  {
    name: 'harness_health',
    kind: 'read',
    description:
      'Estado de los cuatro arneses según sus heartbeats reales: conectado, ejecutando, último latido y si está stale (>60 s).',
    args: [],
  },
  {
    name: 'list_agents',
    kind: 'read',
    description:
      'Agentes registrados en la sesión de orquestación actual (agentKey, nombre, rol y estado). No permite consultar otra sesión.',
    args: [],
  },
  {
    name: 'get_activity_result',
    kind: 'read',
    description:
      'Recupera el resultado real persistido de UNA actividad concreta (bajo demanda). Úsalo para interpretar qué encontró el arnés y decidir el siguiente paso; no cargues todos los resultados. Con waitMs espera a que el worker termine si sigue en cola.',
    args: [
      {
        name: 'activityId',
        type: 'string',
        required: true,
        description: 'activityId devuelto por list_activities, run_overview o invoke_extension.',
      },
      {
        name: 'waitMs',
        type: 'number',
        description: 'Espera máxima en milisegundos (0–10000) si la actividad sigue en cola o ejecutándose.',
      },
    ],
  },
  {
    name: 'list_extensions',
    kind: 'read',
    description:
      'Capacidades (MCP/tools) asignadas a este agente en esta sesión. Devuelve key, tipo, tools permitidas y si están habilitadas. Solo lectura.',
    args: [],
  },
  {
    name: 'list_extension_tools',
    kind: 'read',
    description:
      'Devuelve las tools reales de tus capacidades asignadas con nombre, descripción y esquema de argumentos (leído del servidor MCP o del registro nativo). Úsala antes de invoke_extension si no conoces los argumentos exactos.',
    args: [
      {
        name: 'extensionKey',
        type: 'string',
        description: 'Filtra por una capacidad concreta (ver list_extensions). Si se omite, devuelve todas.',
      },
    ],
  },
  {
    name: 'invoke_extension',
    kind: 'read',
    description:
      'Ejecuta una tool de una capacidad asignada. La encola en la cola durable y espera unos segundos al worker: si termina, devuelve el estado y el resultado real; si sigue en cola, devuelve activityId para consultar con get_activity_result. Solo tools de lectura; las escrituras externas están deshabilitadas.',
    args: [
      { name: 'extensionKey', type: 'string', required: true, description: 'key de la capacidad (ver list_extensions).' },
      { name: 'toolId', type: 'string', required: true, description: 'Nombre exacto de la tool permitida (ver list_extension_tools).' },
      { name: 'args', type: 'object', description: 'Argumentos de la tool (sin secretos).' },
    ],
  },
  {
    name: 'get_company_blueprint',
    kind: 'read',
    description:
      'Consulta el Company Blueprint del workspace: identidad, sitio, productos, propuesta de valor, cliente ideal, modelo, canales y recursos. Devuelve cada sección con su estado (confirmed | researched | hypothesis | unknown), fuentes y los huecos explícitos. Solo lectura.',
    args: [],
  },
  {
    name: 'consult_agent',
    kind: 'write',
    direct: true,
    description:
      'Consulta a otro agente nativo de la sesión (orquestador o especialista autorizado). Es una consulta SÍNCRONA, sin herramientas y sin recursión: el destinatario responde con su propia memoria relevante, intención, Company Blueprint y contrato. No ejecuta acciones ni crea actividades. Devuelve la respuesta real para que la sintetices.',
    args: [
      { name: 'agentKey', type: 'string', required: true, description: 'agentKey real del destinatario (p. ej. marketing, prospecting, b2b, support).' },
      { name: 'question', type: 'string', required: true, description: 'Pregunta concreta y breve; incluye qué decisión necesitas.' },
      {
        name: 'contextRefs',
        type: 'object',
        description:
          'Cápsula explícita: { blueprintKeys?: string[], activityIds?: string[], runIds?: string[], includeSenderSummary?: boolean, constraints?: string[] }. No se envía el historial privado completo.',
      },
      { name: 'threadId', type: 'string', description: 'Hilo existente para mantener la trazabilidad.' },
    ],
  },
  {
    name: 'send_agent_message',
    kind: 'write',
    direct: true,
    description:
      'Envía un mensaje asíncrono a otro agente de la sesión (compartir información, pedir colaboración o entregar un resultado). Se persiste en su inbox; no lo despierta, no lo ejecuta y no crea actividades.',
    args: [
      { name: 'toAgentKey', type: 'string', required: true, description: 'agentKey del destinatario.' },
      { name: 'purpose', type: 'string', required: true, description: 'share | collaboration | result' },
      { name: 'body', type: 'string', required: true, description: 'Mensaje breve y autosuficiente.' },
      { name: 'subject', type: 'string', description: 'Asunto corto.' },
      { name: 'contextRefs', type: 'object', description: 'Referencias explícitas (Blueprint, actividad, run).' },
      { name: 'threadId', type: 'string', description: 'Hilo existente.' },
      { name: 'parentMessageId', type: 'string', description: 'Mensaje al que responde.' },
    ],
  },
  {
    name: 'list_agent_messages',
    kind: 'read',
    description:
      'Lista mensajes internos de la sesión: inbox, enviados, un hilo completo o la sesión. Devuelve remitente, destinatario, propósito, estado, cuerpo y referencias.',
    args: [
      { name: 'direction', type: 'string', required: true, description: 'inbox | sent | thread | session' },
      { name: 'agentKey', type: 'string', description: 'Para inbox/sent; por defecto tu propio agentKey.' },
      { name: 'threadId', type: 'string', description: 'Requerido para direction=thread.' },
      { name: 'limit', type: 'number', description: '1–50 (default 20).' },
    ],
  },
  {
    name: 'request_delegation',
    kind: 'write',
    direct: true,
    description:
      'Solicita a otro agente que se encargue de una actividad. Solo crea un mensaje delegation_request con la actividad propuesta: NO la ejecuta ni la encola. La delegación real sigue requiriendo confirmación humana mediante assign_activity.',
    args: [
      { name: 'toAgentKey', type: 'string', required: true, description: 'agentKey del especialista.' },
      { name: 'activity', type: 'string', required: true, description: 'Clave de actividad del catálogo.' },
      { name: 'input', type: 'object', description: 'Input propuesto (sin secretos).' },
      { name: 'title', type: 'string', description: 'Título corto.' },
      { name: 'reason', type: 'string', description: 'Por qué se delega y qué se espera.' },
      { name: 'threadId', type: 'string', description: 'Hilo existente.' },
    ],
  },
  {
    name: 'get_harness_contract',
    kind: 'read',
    description:
      'Evalúa el contrato y la preparación de un arnés (o de los cuatro) contra el Company Blueprint, las capacidades asignadas y la intención vigente. Devuelve qué tenemos, qué falta, qué es investigable, qué necesita el humano, qué actividades pueden comenzar, qué capacidades son futuras y el estado de cada requisito (confirmed/researched/hypothesis/unknown). Solo lectura.',
    args: [
      { name: 'harnessType', type: 'string', description: 'marketing | prospecting | b2b | support. Si se omite, evalúa los cuatro.' },
      { name: 'activity', type: 'string', description: 'Enfoca una actividad concreta del contrato.' },
      {
        name: 'additionalRequirements',
        type: 'object',
        description:
          'Requisitos adicionales que identifiques por contexto: [{kind:"knowledge"|"capability"|"input", key, label?, reason?, activity?, required?}]. El motor verifica su disponibilidad real; por defecto son advisory y no bloquean. Marca required:true solo si de verdad bloquea la actividad.',
      },
    ],
  },
  {
    name: 'save_company_blueprint',
    kind: 'write',
    direct: true,
    description:
      'Guarda investigaciones e hipótesis en el Company Blueprint del workspace. Se aplica en el turno como información PENDIENTE DE REVISIÓN (researched o hypothesis); nunca la marca como confirmada ni sobrescribe una sección confirmada. Cada sección exige al menos una fuente real (URL, tool o activityId).',
    args: [
      {
        name: 'sections',
        type: 'object',
        required: true,
        description:
          'Array de { key, values: string[], status: "researched" | "hypothesis", sources: [{kind: "user"|"url"|"tool"|"activity"|"inference", label, url?, tool?, activityId?, runId?}], notes? }. Keys: identity, website, products_services, value_proposition, ideal_customer, business_model, channels, resources_constraints.',
      },
      { name: 'summary', type: 'string', description: 'Resumen breve de lo investigado y de lo que sigue faltando.' },
    ],
  },
  {
    name: 'assign_activity',
    kind: 'write',
    description:
      'Propone encolar una actividad real de un arnés (crea run + actividad queued; la ejecuta el worker). Requiere confirmación del operador.',
    args: [
      { name: 'harnessType', type: 'string', description: 'Orquestador: arnés destino (obligatorio). Agente de arnés: se ignora; el servidor usa el suyo.' },
      {
        name: 'activity',
        type: 'string',
        required: true,
        description:
          'Clave exacta del catálogo: support_ticket_triage | incident_triage | b2b_intake_original | account_qualification | github_discovery_original | github_discovery | marketing_campaign | site_audit.',
      },
      { name: 'input', type: 'object', description: 'Input de la actividad según su definición (sin secretos).' },
      { name: 'title', type: 'string', description: 'Título corto opcional para el run.' },
    ],
  },
  {
    name: 'request_control',
    kind: 'write',
    description:
      'Propone registrar una solicitud de pause o kill para un agente de un run. Es una SOLICITUD: no se confirma hasta que llegue agent.paused/agent.stopped. Requiere confirmación del operador.',
    args: [
      { name: 'runId', type: 'string', required: true, description: 'runId del run.' },
      { name: 'agentKey', type: 'string', required: true, description: 'agentKey del agente.' },
      { name: 'command', type: 'string', required: true, description: 'pause | kill.' },
    ],
  },
  {
    name: 'get_intentions',
    kind: 'read',
    description:
      'Consulta la intención general de la sesión y las intenciones particulares de los arneses. Úsalo para saber el rumbo antes de decidir.',
    args: [],
  },
  {
    name: 'get_my_intention',
    kind: 'read',
    description:
      'Consulta tu intención particular (y la intención general de la sesión). Úsalo si necesitas recordar tu mandato.',
    args: [],
  },
  {
    name: 'set_strategy',
    kind: 'write',
    direct: true,
    description:
      'Define/actualiza la intención general y deriva intenciones particulares para los arneses. Texto breve (≤600 caracteres por intención). No es una orden de ejecución: los arneses deciden cómo cumplirla.',
    args: [
      { name: 'strategic', type: 'string', description: 'Intención general de la sesión (una o dos frases).' },
      {
        name: 'harnessIntentions',
        type: 'object',
        description: 'Lista de { harnessType, body } con una intención breve por arnés.',
      },
    ],
  },
  {
    name: 'set_harness_intention',
    kind: 'write',
    direct: true,
    description:
      'Actualiza la intención particular de un arnés concreto (intervención directa del usuario). Texto breve (≤600 caracteres).',
    args: [
      { name: 'harnessType', type: 'string', required: true, description: 'support | b2b | prospecting | marketing.' },
      { name: 'body', type: 'string', required: true, description: 'Intención breve del arnés.' },
    ],
  },
  {
    name: 'set_my_intention',
    kind: 'write',
    description:
      'Propone cambiar tu propia intención particular cuando el usuario te lo pida. Requiere confirmación del operador; no se aplica en el turno. Texto breve (≤600 caracteres).',
    args: [{ name: 'body', type: 'string', required: true, description: 'Nueva intención breve.' }],
  },
];

export function getAgentTool(name: string): AgentToolDef | null {
  return AGENT_TOOLS.find((tool) => tool.name === name) ?? null;
}

export function isWriteTool(name: string): boolean {
  return getAgentTool(name)?.kind === 'write';
}

/** Tools disponibles para un agente. El orquestador ve todas; un arnés solo las suyas. */
const HARNESS_TOOL_NAMES: AgentToolName[] = [
  'list_activities',
  'get_activity_result',
  'assign_activity',
  'get_my_intention',
  'set_my_intention',
  // Capacidades asignadas al agente: cada arnés puede descubrirlas e invocarlas
  // (solo lectura). El servidor revalida que la asignación sea de ese agente.
  'list_extensions',
  'list_extension_tools',
  'invoke_extension',
  'get_company_blueprint',
  'get_harness_contract',
  'consult_agent',
  'send_agent_message',
  'list_agent_messages',
  'request_delegation',
];

/** Tools que solo tienen sentido para un arnés (no para el orquestador). */
const HARNESS_ONLY_TOOL_NAMES = new Set<AgentToolName>(['get_my_intention', 'set_my_intention']);

export function toolsForAgent(
  harnessType: string | null,
  options: { authorized?: boolean; orchestrator?: boolean } = {}
): AgentToolDef[] {
  if (options.authorized === false) return [];
  if (harnessType) return AGENT_TOOLS.filter((tool) => HARNESS_TOOL_NAMES.includes(tool.name));
  if (options.orchestrator === false) return [];
  return AGENT_TOOLS.filter((tool) => !HARNESS_ONLY_TOOL_NAMES.has(tool.name));
}

export function isToolAllowedForAgent(
  name: string,
  harnessType: string | null,
  options: { authorized?: boolean; orchestrator?: boolean } = {}
): boolean {
  return toolsForAgent(harnessType, options).some((tool) => tool.name === name);
}

/** Escritura de intención que se aplica en el turno (sin propuesta). */
export function isDirectWrite(name: string): boolean {
  return getAgentTool(name)?.direct === true;
}
