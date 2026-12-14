/**
 * P0 — Canonicalización y hashing.
 *
 * Todo artefacto de P0 (traza, provenance, auditoría) se firma sobre una
 * serialización canónica: claves ordenadas, sin `undefined`, números finitos.
 * Sin esto, dos ejecuciones equivalentes producen hashes distintos y la
 * reproducibilidad es una ilusión.
 */
import { createHash } from 'node:crypto';

export function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonical: número no finito');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item === undefined ? null : item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  throw new TypeError(`canonical: tipo no soportado (${typeof value})`);
}

export function sha256(value) {
  const input = typeof value === 'string' ? value : canonical(value);
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function shortSha(hash) {
  return typeof hash === 'string' ? hash.slice(0, 12) : '';
}

/** Hash de contenido: se calcula sobre el texto tal cual, no sobre su JSON. */
export function sha256Text(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}
