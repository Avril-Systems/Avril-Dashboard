/**
 * Daemon local con cola durable, lease y recuperación (P4).
 *
 * El estado de la cola vive en un JSON propio (o en memoria con path=null).
 * No sustituye a la cola de Convex (`harnessActivities`): es la cola del modo
 * local/self-host para ejecutar turnos del kernel sin la app.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export type QueuePayload = {
  turnId: string;
  organizationId: string;
  sessionId: string;
  agentKey: string;
  message: string;
  actorId?: string;
  actorRole?: string;
  tools?: string[];
  maxSteps?: number;
};

export type QueueStatus = 'queued' | 'running' | 'completed' | 'failed';

export type QueueItem = {
  id: string;
  status: QueueStatus;
  payload: QueuePayload;
  attempts: number;
  claimedBy: string | null;
  leaseExpiresAt: number | null;
  createdAt: number;
  updatedAt: number;
  error?: string | null;
};

type QueueState = { items: QueueItem[]; seq: number };

function emptyState(): QueueState {
  return { items: [], seq: 0 };
}

export class FileQueue {
  private readonly path: string | null;
  private state: QueueState;

  private constructor(path: string | null, state: QueueState) {
    this.path = path;
    this.state = state;
  }

  static async open(path: string | null): Promise<FileQueue> {
    if (!path) return new FileQueue(null, emptyState());
    try {
      const raw = await readFile(path, 'utf8');
      return new FileQueue(path, { ...emptyState(), ...(JSON.parse(raw) as QueueState) });
    } catch {
      return new FileQueue(path, emptyState());
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.path);
  }

  async enqueue(payload: QueuePayload, nowMs = Date.now()): Promise<QueueItem> {
    const item: QueueItem = {
      id: `q_${this.state.seq++}`,
      status: 'queued',
      payload,
      attempts: 0,
      claimedBy: null,
      leaseExpiresAt: null,
      createdAt: nowMs,
      updatedAt: nowMs,
    };
    this.state.items.push(item);
    await this.save();
    return item;
  }

  async list(): Promise<QueueItem[]> {
    return this.state.items.map((item) => ({ ...item }));
  }

  async claim(workerId: string, leaseMs: number, nowMs = Date.now()): Promise<QueueItem | null> {
    await this.reclaimExpired(nowMs);
    const item = this.state.items.find((candidate) => candidate.status === 'queued');
    if (!item) return null;
    item.status = 'running';
    item.attempts += 1;
    item.claimedBy = workerId;
    item.leaseExpiresAt = nowMs + leaseMs;
    item.updatedAt = nowMs;
    await this.save();
    return { ...item };
  }

  async complete(id: string, nowMs = Date.now()): Promise<void> {
    const item = this.state.items.find((candidate) => candidate.id === id);
    if (!item) return;
    item.status = 'completed';
    item.claimedBy = null;
    item.leaseExpiresAt = null;
    item.updatedAt = nowMs;
    await this.save();
  }

  async fail(id: string, error: string, nowMs = Date.now()): Promise<void> {
    const item = this.state.items.find((candidate) => candidate.id === id);
    if (!item) return;
    item.status = 'failed';
    item.error = error;
    item.claimedBy = null;
    item.leaseExpiresAt = null;
    item.updatedAt = nowMs;
    await this.save();
  }

  /** Devuelve al estado `queued` los trabajos con lease vencido. */
  async reclaimExpired(nowMs = Date.now()): Promise<number> {
    let reclaimed = 0;
    for (const item of this.state.items) {
      if (item.status === 'running' && typeof item.leaseExpiresAt === 'number' && item.leaseExpiresAt <= nowMs) {
        item.status = 'queued';
        item.claimedBy = null;
        item.leaseExpiresAt = null;
        item.updatedAt = nowMs;
        reclaimed += 1;
      }
    }
    if (reclaimed > 0) await this.save();
    return reclaimed;
  }
}

export type DaemonDeps = {
  queue: FileQueue;
  workerId: string;
  handler: (item: QueueItem) => Promise<void>;
  leaseMs?: number;
  nowMs?: () => number;
};

export type DaemonTickResult = {
  recovered: number;
  claimed: boolean;
  itemId: string | null;
  ok: boolean;
};

/** Un ciclo del daemon: recupera leases vencidos, reclama y ejecuta uno. */
export async function runDaemonOnce(deps: DaemonDeps): Promise<DaemonTickResult> {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const recovered = await deps.queue.reclaimExpired(nowMs());
  const item = await deps.queue.claim(deps.workerId, deps.leaseMs ?? 600_000, nowMs());
  if (!item) return { recovered, claimed: false, itemId: null, ok: true };
  try {
    await deps.handler(item);
    await deps.queue.complete(item.id, nowMs());
    return { recovered, claimed: true, itemId: item.id, ok: true };
  } catch (error) {
    await deps.queue.fail(item.id, error instanceof Error ? error.message : String(error), nowMs());
    return { recovered, claimed: true, itemId: item.id, ok: false };
  }
}


/** ---------- Scheduler simple: jobs con intervalo y enqueue en la cola ---------- */

export type ScheduleJob = {
  id: string;
  intervalMs: number;
  nextRunAt: number;
  payload: QueuePayload;
};

type SchedulerState = { jobs: ScheduleJob[]; seq: number };

export class Scheduler {
  private readonly path: string | null;
  private state: SchedulerState;

  private constructor(path: string | null, state: SchedulerState) {
    this.path = path;
    this.state = state;
  }

  static async open(path: string | null): Promise<Scheduler> {
    if (!path) return new Scheduler(null, { jobs: [], seq: 0 });
    try {
      const raw = await readFile(path, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SchedulerState>;
      return new Scheduler(path, { jobs: parsed.jobs ?? [], seq: parsed.seq ?? 0 });
    } catch {
      return new Scheduler(path, { jobs: [], seq: 0 });
    }
  }

  private async save(): Promise<void> {
    if (!this.path) return;
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.path);
  }

  async add(payload: QueuePayload, intervalMs: number, nowMs = Date.now()): Promise<ScheduleJob> {
    const job: ScheduleJob = {
      id: `s_${this.state.seq++}`,
      intervalMs: Math.max(1_000, intervalMs),
      nextRunAt: nowMs + Math.max(1_000, intervalMs),
      payload,
    };
    this.state.jobs.push(job);
    await this.save();
    return job;
  }

  async list(): Promise<ScheduleJob[]> {
    return this.state.jobs.map((job) => ({ ...job }));
  }

  /** Encola un job por cada vencimiento (sin ráfagas: siguiente = now + intervalo). */
  async tick(nowMs: number, queue: FileQueue): Promise<number> {
    let enqueued = 0;
    for (const job of this.state.jobs) {
      if (job.nextRunAt > nowMs) continue;
      await queue.enqueue(job.payload, nowMs);
      enqueued += 1;
      job.nextRunAt = nowMs + job.intervalMs;
    }
    if (enqueued > 0) await this.save();
    return enqueued;
  }
}


/** ---------- Heartbeat del daemon (P4) ---------- */

export type DaemonHeartbeat = {
  workerId: string;
  at: string;
  queue: { queued: number; running: number; failed: number; completed: number };
  updatedAt: number;
};

export async function writeHeartbeat(path: string | null, heartbeat: DaemonHeartbeat): Promise<void> {
  if (!path) return;
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(heartbeat), 'utf8');
  await rename(tmp, path);
}

export async function readHeartbeat(path: string): Promise<DaemonHeartbeat | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as DaemonHeartbeat;
  } catch {
    return null;
  }
}
