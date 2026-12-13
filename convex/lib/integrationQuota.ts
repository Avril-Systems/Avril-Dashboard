/**
 * Cuota interna de integraciones MCP.
 *
 * Google MCP tiene una cuota por proyecto (compartida entre todas las
 * organizaciones), así que Avril impone su propio límite por organización,
 * proveedor y servicio antes de encolar la llamada. La cuota es configurable
 * por extensión (`config.dailyQuota`) y, si falta, por entorno
 * (`GOOGLE_MCP_DAILY_QUOTA`, por defecto 100).
 *
 * Se cuenta el intento (no el éxito): una llamada que falla en Google también
 * consume cuota, igual que en la mayoría de APIs.
 */

export const DEFAULT_DAILY_QUOTA = 100;
export const MAX_DAILY_QUOTA = 10_000;

export function quotaDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function positiveInt(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) return null;
  const truncated = Math.trunc(parsed);
  if (truncated < 1) return null;
  return Math.min(MAX_DAILY_QUOTA, truncated);
}

export function resolveDailyQuota(config: unknown, envValue: string | undefined): number {
  const fromConfig =
    config && typeof config === 'object' && !Array.isArray(config)
      ? positiveInt((config as Record<string, unknown>).dailyQuota)
      : null;
  if (fromConfig) return fromConfig;
  return positiveInt(envValue) ?? DEFAULT_DAILY_QUOTA;
}

export type QuotaDecision =
  | { allowed: true; used: number; limit: number; day: string }
  | { allowed: false; used: number; limit: number; day: string; service: string };

/**
 * Incrementa el contador del día de forma atómica dentro de una mutation de
 * Convex. No lanza: el llamador decide cómo reportar `allowed:false`.
 */
export async function consumeIntegrationQuota(
  ctx: { db: any },
  input: {
    organizationId: string;
    provider: string;
    service: string;
    limit: number;
    now?: number;
  },
): Promise<QuotaDecision> {
  const day = quotaDay(input.now);
  const existing = await ctx.db
    .query('integrationUsage')
    .withIndex('by_org_provider_service_day', (q: any) =>
      q
        .eq('organizationId', input.organizationId)
        .eq('provider', input.provider)
        .eq('service', input.service)
        .eq('day', day),
    )
    .first();

  const used = existing?.count ?? 0;
  if (used >= input.limit) {
    return { allowed: false, used, limit: input.limit, day, service: input.service };
  }

  const timestamp = new Date(input.now ?? Date.now()).toISOString();
  if (existing) {
    await ctx.db.patch(existing._id, { count: used + 1, updatedAt: timestamp });
  } else {
    await ctx.db.insert('integrationUsage', {
      organizationId: input.organizationId,
      provider: input.provider,
      service: input.service,
      day,
      count: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  return { allowed: true, used: used + 1, limit: input.limit, day };
}
