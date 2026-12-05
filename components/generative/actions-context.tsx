'use client';

import { createContext, useContext } from 'react';

export type GenUiActions = {
  /** null = todavía no sabemos qué propuestas siguen pendientes. */
  pendingProposalIds: Set<string> | null;
  busyProposalId: string | null;
  onConfirmProposal: (proposalId: string) => void;
  onCancelProposal: (proposalId: string) => void;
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
