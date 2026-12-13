/**
 * Soporte de pruebas para OAuth.
 *
 * Incluye una base Convex simulada mínima (query/withIndex/eq/lt/order/take,
 * get/insert/patch/delete) para ejecutar los `_handler` reales de
 * `convex/oauth.ts` sin deployment, y utilidades de fixtures/env.
 *
 * Solo para pruebas locales. No se importa desde código de producción.
 */
import crypto from 'node:crypto';

export function makeEncryptionKey() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Configura el entorno mínimo que leen config/tokenCipher. */
export function setOAuthEnv(overrides = {}) {
  const env = {
    CONVEX_SERVER_SECRET: 'test-server-secret',
    CONVEX_URL: 'https://example.convex.cloud',
    OAUTH_TOKEN_ENCRYPTION_KEY: makeEncryptionKey(),
    DIGITALOCEAN_OAUTH_CLIENT_ID: 'test-client-id',
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return env;
}

function makeQ() {
  const q = {
    eq(field, value) {
      q.__conds.push({ op: 'eq', field, value });
      return q;
    },
    lt(field, value) {
      q.__conds.push({ op: 'lt', field, value });
      return q;
    },
    gt(field, value) {
      q.__conds.push({ op: 'gt', field, value });
      return q;
    },
    lte(field, value) {
      q.__conds.push({ op: 'lte', field, value });
      return q;
    },
    __conds: [],
  };
  return q;
}

function matches(row, conds) {
  return conds.every(({ op, field, value }) => {
    const current = row[field];
    if (op === 'eq') return String(current) === String(value);
    if (op === 'lt') return Number(current) < Number(value);
    if (op === 'gt') return Number(current) > Number(value);
    if (op === 'lte') return Number(current) <= Number(value);
    return true;
  });
}

export function createFakeDb(seed = {}) {
  const tables = {};
  let counter = 1;

  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = rows.map((row, index) => ({
      _id: row._id ?? `${name}:${index + 1}`,
      _creationTime: row._creationTime ?? index + 1,
      ...row,
    }));
  }

  const table = (name) => {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  };

  function makeQuery(name) {
    const q = makeQ();
    let order = null;
    let limit = Infinity;
    const api = {
      withIndex(_indexName, fn) {
        fn(q);
        return api;
      },
      order(direction) {
        order = direction;
        return api;
      },
      async collect() {
        let rows = table(name).filter((row) => matches(row, q.__conds));
        if (order === 'desc') rows = [...rows].sort((a, b) => b._creationTime - a._creationTime);
        if (order === 'asc') rows = [...rows].sort((a, b) => a._creationTime - b._creationTime);
        return rows.slice(0, limit);
      },
      async take(n) {
        limit = n;
        return api.collect();
      },
      async first() {
        const [row] = await api.take(1);
        return row ?? null;
      },
      async unique() {
        const rows = await api.collect();
        return rows[0] ?? null;
      },
    };
    return api;
  }

  function findById(id) {
    for (const name of Object.keys(tables)) {
      const row = tables[name].find((candidate) => candidate._id === id);
      if (row) return { name, row };
    }
    return null;
  }

  return {
    tables,
    query(name) {
      return makeQuery(name);
    },
    async get(id) {
      return findById(id)?.row ?? null;
    },
    async insert(name, doc) {
      const _id = `${name}:${counter++}`;
      const row = { _id, _creationTime: counter, ...doc };
      table(name).push(row);
      return _id;
    },
    async patch(id, patch) {
      const found = findById(id);
      if (!found) throw new Error(`patch: no existe ${id}`);
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete found.row[key];
        else found.row[key] = value;
      }
    },
    async delete(id) {
      const found = findById(id);
      if (!found) return;
      tables[found.name] = tables[found.name].filter((row) => row._id !== id);
    },
  };
}

/** Organización con tres actores: admin, operator y outsider (sin membresía). */
export function seedOrganization(overrides = {}) {
  return {
    organizations: [
      { _id: 'organizations:org_a', name: 'Org A' },
      { _id: 'organizations:org_b', name: 'Org B' },
    ],
    users: [
      { _id: 'users:admin', walletAddress: '0xadmin' },
      { _id: 'users:operator', walletAddress: '0xoperator' },
      { _id: 'users:viewer', walletAddress: '0xviewer' },
      { _id: 'users:outsider', walletAddress: '0xoutsider' },
    ],
    memberships: [
      { _id: 'memberships:1', organizationId: 'organizations:org_a', userId: 'users:admin', role: 'admin' },
      { _id: 'memberships:2', organizationId: 'organizations:org_a', userId: 'users:operator', role: 'operator' },
      { _id: 'memberships:3', organizationId: 'organizations:org_a', userId: 'users:viewer', role: 'viewer' },
    ],
    ...overrides,
  };
}

export const ACTORS = {
  admin: '0xadmin',
  operator: '0xoperator',
  viewer: '0xviewer',
  outsider: '0xoutsider',
};

export const ORG_A = 'organizations:org_a';
export const ORG_B = 'organizations:org_b';

/** Error legible de ConvexError para asserts. */
export function describeError(error) {
  const data = error && typeof error === 'object' && 'data' in error ? JSON.stringify(error.data) : '';
  return `${error?.message ?? error} ${data}`;
}

export async function expectRejection(promise, pattern) {
  try {
    await promise;
  } catch (error) {
    const text = describeError(error);
    if (pattern && !pattern.test(text)) {
      throw new Error(`Rechazo inesperado: ${text}`);
    }
    return text;
  }
  throw new Error('Se esperaba un rechazo y no ocurrió.');
}
