/**
 * Selección mínima de tools por agente y turno.
 *
 * No sustituye al catálogo: reduce lo que se envía al proveedor. `load_tools`
 * permite expandir el set bajo demanda y conserva el catálogo completo como
 * fuente de verdad.
 */
import type { AgentToolDef } from './toolCatalog.ts';

const ORCHESTRATOR_BASE = [
  'get_operating_state',
  'get_company_blueprint',
  'save_company_blueprint',
  'invoke_extension',
  'list_extensions',
  'list_extension_tools',
  'get_activity_result',
  'delegate_to_agent',
  'get_delegation_result',
  'cancel_delegation',
  'data_list_collections',
  'data_query_records',
  'data_upsert_record',
  'load_tools',
];

const HARNESS_BASE = [
  'get_my_intention',
  'set_my_intention',
  'invoke_extension',
  'get_activity_result',
  'get_operating_state',
  'get_company_blueprint',
  'data_list_collections',
  'data_query_records',
  'data_upsert_record',
  'load_tools',
];

export function selectAgentTools(input: {
  allTools: AgentToolDef[];
  harnessType?: string | null;
  orchestrator: boolean;
  loaded?: Iterable<string>;
  recent?: Iterable<string>;
  maxTools?: number;
}): AgentToolDef[] {
  const allowed = new Map<string, AgentToolDef>(input.allTools.map((tool) => [tool.name, tool]));
  const names = new Set<string>(
    input.harnessType ? HARNESS_BASE : input.orchestrator ? ORCHESTRATOR_BASE : [],
  );
  for (const name of input.loaded ?? []) names.add(name);
  for (const name of input.recent ?? []) names.add(name);
  if (allowed.has('load_tools')) names.add('load_tools');

  const selected: AgentToolDef[] = [];
  for (const name of names) {
    const tool = allowed.get(name);
    if (!tool) continue;
    selected.push(tool);
  }
  // Respeta el orden del catálogo para mantener la caché de prompt estable.
  const order = new Map(input.allTools.map((tool, index) => [tool.name, index]));
  selected.sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
  return selected.slice(0, Math.max(1, input.maxTools ?? 14));
}
