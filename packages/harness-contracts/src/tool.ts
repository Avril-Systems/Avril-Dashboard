/**
 * Tipos de herramienta compartidos por catálogo, validador y UI.
 *
 * `AgentToolName` vive en el catálogo (es la lista de capacidades); aquí solo
 * la forma de una tool, para que contratos y kernel no dependan del catálogo.
 */
export type AgentToolKind = 'read' | 'write';

export type AgentToolArg = {
  name: string;
  type: 'string' | 'number' | 'object' | 'array' | 'boolean';
  required?: boolean;
  itemType?: 'string' | 'object';
  description: string;
};

export type AgentToolDef<Name extends string = string> = {
  name: Name;
  kind: AgentToolKind;
  /** Escrituras de intención: se aplican en el turno (no requieren confirmación). */
  direct?: boolean;
  description: string;
  args: AgentToolArg[];
  /** Condiciones que el prompt exige antes de usar la tool (el ejecutor las revalida). */
  preconditions?: string[];
};
