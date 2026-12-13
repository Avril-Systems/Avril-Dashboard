'use client';

import type { ActionBlock } from '@/src/modules/generativeUi/schema';
import { ConnectIntegrationCard } from './connect-integration';

/**
 * Despachador de acciones. El catálogo es cerrado: el modelo solo elige
 * `kind`; el resto lo valida el servidor.
 */
export function ActionCard({ block }: { block: ActionBlock }) {
  if (block.props.kind === 'connect_integration') {
    return <ConnectIntegrationCard block={block} />;
  }
  return null;
}
