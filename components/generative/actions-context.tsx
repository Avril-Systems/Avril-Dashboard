'use client';

import { createContext, useContext } from 'react';

export type ChatActionIntent = 'connect' | 'request' | 'enable';

export type ChatActionResult = {
  ok: boolean;
  status?: string;
  connectUrl?: string | null;
  verificationCode?: string | null;
  message?: string;
  assigned?: boolean;
  tools?: string[];
  error?: { code?: string; message?: string };
};

export type GenUiActions = {
  /** null = todavía no sabemos qué propuestas siguen pendientes. */
  pendingProposalIds: Set<string> | null;
  busyProposalId: string | null;
  onConfirmProposal: (proposalId: string, overrides?: { budget?: number }) => void;
  onCancelProposal: (proposalId: string) => void;
  /** Sesión activa para acciones acotadas, como activar el equipo desde el chat. */
  sessionId: string | null;
  /** Agente activo para consultar si la capacidad ya está habilitada. */
  agentKey?: string | null;
  /** Agentes ya activos, para no ofrecer duplicados en `team_picker`. */
  activeAgentKeys: string[];
  /** Tras activar, el chat continúa con intenciones y planificación. */
  onTeamActivated: (keys: string[]) => void;
  /** Acciones estructuradas del chat (connect_integration y futuras). */
  onAction?: (messageId: string, actionId: string, intent: ChatActionIntent) => Promise<ChatActionResult>;
  /** Continuación explícita después de completar una acción. */
  onContinue?: (messageId: string, actionId: string, continuation?: { activityId?: string; runId?: string }) => void;
};

const GenUiActionsContext = createContext<GenUiActions | null>(null);

export function GenUiActionsProvider({
  value,
  children,
}: {
  value: GenUiActions;
  children: React.ReactNode;
}) {
  return <GenUiActionsContext.Provider value={value}>{children}</GenUiActionsContext.Provider>;
}

export function useGenUiActions(): GenUiActions | null {
  return useContext(GenUiActionsContext);
}
