/**
 * Perfiles gestionados de P8: local, server y seat.
 *
 * Un perfil fija valores operativos (almacenamiento, bind del API, intervalos
 * del daemon y RootRouter) sin cambiar el kernel. Las variables de entorno
 * concretas siguen teniendo prioridad.
 */
export type ProfileName = 'local' | 'server' | 'seat';

export type HarnessProfile = {
  name: ProfileName;
  storage: 'file' | 'convex';
  api: { host: string; port: number; tokenEnv: string };
  daemon: { intervalMs: number; leaseMs: number };
  inference: 'env' | 'fake';
  rootrouter: boolean;
};

const BASE = {
  api: { tokenEnv: 'AVRIL_API_TOKEN' },
  daemon: { intervalMs: 1_000, leaseMs: 600_000 },
};

export function resolveProfile(env: Record<string, string | undefined> = process.env): HarnessProfile {
  const requested = env.AVRIL_PROFILE;
  const name: ProfileName = requested === 'server' || requested === 'seat' ? requested : 'local';
  const port = Number(env.AVRIL_API_PORT ?? 8_787);
  const intervalMs = Number(env.AVRIL_DAEMON_INTERVAL_MS ?? BASE.daemon.intervalMs);
  const leaseMs = Number(env.AVRIL_DAEMON_LEASE_MS ?? BASE.daemon.leaseMs);
  const rootrouter = env.AVRIL_ROOTROUTER !== '0';
  const inference = env.AVRIL_FAKE === '1' ? 'fake' : 'env';

  if (name === 'server' || name === 'seat') {
    return {
      name,
      storage: 'convex',
      api: { host: env.AVRIL_API_HOST ?? '0.0.0.0', port: Number.isFinite(port) ? port : 8_787, tokenEnv: BASE.api.tokenEnv },
      daemon: {
        intervalMs: Number.isFinite(intervalMs) ? intervalMs : BASE.daemon.intervalMs,
        leaseMs: Number.isFinite(leaseMs) ? leaseMs : BASE.daemon.leaseMs,
      },
      inference,
      rootrouter,
    };
  }
  return {
    name: 'local',
    storage: 'file',
    api: { host: env.AVRIL_API_HOST ?? '127.0.0.1', port: Number.isFinite(port) ? port : 8_787, tokenEnv: BASE.api.tokenEnv },
    daemon: {
      intervalMs: Number.isFinite(intervalMs) ? intervalMs : BASE.daemon.intervalMs,
      leaseMs: Number.isFinite(leaseMs) ? leaseMs : BASE.daemon.leaseMs,
    },
    inference,
    rootrouter,
  };
}
