/**
 * `fetch` para clientes Convex del servidor.
 *
 * En Next.js 14 las peticiones `fetch` dentro de Route Handlers GET se guardan
 * en el Data Cache por defecto. Las queries de Convex van por POST a
 * `/api/query`, así que sin `cache: 'no-store'` una lectura puede quedar
 * congelada para siempre (p. ej. un gateway que aún no existía cuando se
 * consultó por primera vez). Este wrapper desactiva esa caché.
 */
export const noStoreFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, cache: 'no-store' });
