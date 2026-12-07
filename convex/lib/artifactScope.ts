/**
 * S4 — scope puro de una referencia de artefacto.
 *
 * Se valida antes de revelar un `storageId`: la llamada debe pertenecer al chat,
 * sesión y agente solicitados, y debe tener un artefacto guardado. Es la misma
 * regla que aplica `getToolArtifactRefServer`.
 */
export type ArtifactReferenceRow = {
  chatId: string;
  sessionId: string;
  agentKey: string;
  resultStorageId?: string | null;
};

export function artifactReferenceIssue(input: {
  row: ArtifactReferenceRow;
  chatId: string;
  sessionId: string;
  agentKey: string;
}): string | null {
  if (input.row.chatId !== input.chatId) return 'La referencia no pertenece a este chat.';
  if (input.row.sessionId !== input.sessionId) {
    return 'La referencia no pertenece a esta sesión.';
  }
  if (input.row.agentKey !== input.agentKey) {
    return 'La referencia no pertenece a este agente.';
  }
  if (!input.row.resultStorageId) {
    return 'Esa llamada no tiene un resultado guardado como artefacto.';
  }
  return null;
}
