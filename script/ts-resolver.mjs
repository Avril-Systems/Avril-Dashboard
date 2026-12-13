/**
 * Resolver de imports para pruebas con `node --test`.
 *
 * Next y tsc resuelven `./foo` a `./foo.ts`; el loader nativo de Node no.
 * Este hook añade esa resolución solo en pruebas, sin tocar el código de
 * producción. Debe importarse antes de los módulos que lo necesiten y usar
 * `await import()` para el resto.
 */
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js'];

function firstExisting(baseUrl) {
  try {
    if (fs.existsSync(fileURLToPath(baseUrl)) && fs.statSync(fileURLToPath(baseUrl)).isFile()) return baseUrl;
  } catch {
    // sigue
  }
  for (const ext of EXTENSIONS) {
    const candidate = new URL(baseUrl.href + ext);
    if (fs.existsSync(fileURLToPath(candidate))) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const isEsm = Array.isArray(context.conditions) && context.conditions.includes('import');
    if (!isEsm) return nextResolve(specifier, context);
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    const hasExtension = /\.[a-z0-9]+$/i.test(specifier);
    if (relative && !hasExtension && context.parentURL) {
      const resolved = firstExisting(new URL(specifier, context.parentURL));
      if (resolved) return nextResolve(resolved.href, context);
    }
    return nextResolve(specifier, context);
  },
});
