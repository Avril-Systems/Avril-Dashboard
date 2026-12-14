/**
 * @avril/harness-contracts — versión y política de compatibilidad.
 *
 * Los contratos son la frontera entre el kernel, los adaptadores y los hosts.
 * Cambiar una firma o un significado ES un cambio de versión, no un refactor.
 *
 * Política:
 *   - MAJOR: cambia la forma o el significado de un campo existente.
 *   - MINOR: se añade un campo opcional o un valor a una unión de salida.
 *   - PATCH: correcciones de documentación o validación que no cambian datos.
 */
export const CONTRACTS_VERSION = '1.0.0' as const;
export type ContractsVersion = typeof CONTRACTS_VERSION;

/** Época del proyecto: P1 es la primera extracción de contratos. */
export const CONTRACTS_EPOCH = 'P1' as const;
