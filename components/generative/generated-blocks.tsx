'use client';

import { useMemo } from 'react';
import { parseGenUiDocument } from '@/src/modules/generativeUi/schema';
import { BlockView } from './registry';
import { MessageIdProvider } from './message-context';

/**
 * Renderiza `messages.meta.genui`. Vuelve a validar con Zod en el cliente
 * (defensa en profundidad): si el documento no es válido no se pinta nada, y
 * nunca se muestra JSON crudo al usuario.
 */
export function GeneratedBlocks({ doc, messageId }: { doc: unknown; messageId?: string }) {
  const parsed = useMemo(() => parseGenUiDocument(doc), [doc]);
  if (!parsed.ok) return null;

  return (
    <MessageIdProvider value={messageId ?? null}>
      <div className="mt-2 space-y-2" data-genui="1">
        {parsed.value.blocks.map((block) => (
          <BlockView key={block.id} block={block} />
        ))}
      </div>
    </MessageIdProvider>
  );
}
