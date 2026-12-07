/**
 * S4 — guard de tool duplicada.
 *
 * Una firma repetida en el mismo turno no se vuelve a ejecutar; el loop
 * conserva el error/observación pertinente en lugar de reintentar a ciegas.
 */
export function toolCallSignature(tool: string, args: unknown): string {
  return `${tool}:${JSON.stringify(args ?? {})}`;
}

export function isDuplicateToolSignature(seen: ReadonlySet<string>, signature: string): boolean {
  return seen.has(signature);
}
