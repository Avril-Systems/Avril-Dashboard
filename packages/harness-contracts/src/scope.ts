/**
 * Alcance e identidad: lo mínimo para que un dato no cruce de tenant.
 */
export type Scope = {
  organizationId: string;
  processId?: string | null;
  sessionId?: string | null;
  agentKey?: string | null;
};

export type Actor = {
  /** Identidad estable: usuario, servicio, agente o sistema. */
  id: string;
  kind: 'human' | 'agent' | 'service' | 'system';
  /** Rol efectivo en el momento de la acción, si aplica. */
  role?: string | null;
};

export const ACTOR_KINDS = ['human', 'agent', 'service', 'system'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];
