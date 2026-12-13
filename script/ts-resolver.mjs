/**
 * Resolver de imports para pruebas con `node --test`.
 *
 * Next y tsc resuelven `./foo` a `./foo.ts` y el alias `@/` a la raíz del
 * proyecto; el loader nativo de Node no. Este hook añade ambas resoluciones solo
 * en pruebas, sin tocar el código de producción.
 *
 * Debe importarse antes de los módulos que lo necesiten (imports estáticos se
 * enlazan antes de evaluar; usa `await import()` para el resto).
 */
import { registerHooks } from 'node:module';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = new URL('../', import.meta.url);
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
  for (const ext of EXTENSIONS) {
    const candidate = new URL(baseUrl.href.replace(/\/?$/, '/') + `index${ext}`);
    if (fs.existsSync(fileURLToPath(candidate))) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    // El hook también se aplica a `require` de CommonJS; ahí debe no intervenir.
    const isEsm = Array.isArray(context.conditions) && context.conditions.includes('import');
    if (!isEsm) return nextResolve(specifier, context);

    // Next 14 no expone "next/server" como subpath ESM para Node.
    if (specifier === 'next/server') return nextResolve('next/server.js', context);
    if (specifier.startsWith('@/')) {
      const resolved = firstExisting(new URL(specifier.slice(2), ROOT));
      if (resolved) return nextResolve(resolved.href, context);
    }
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    const hasExtension = /\.[a-z0-9]+$/i.test(specifier);
    if (relative && !hasExtension && context.parentURL) {
      const resolved = firstExisting(new URL(specifier, context.parentURL));
      if (resolved) return nextResolve(resolved.href, context);
    }
    return nextResolve(specifier, context);
  },
});

export const projectRootUrl = ROOT;
export { pathToFileURL };
