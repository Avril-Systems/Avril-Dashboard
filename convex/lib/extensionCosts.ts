/**
 * G4 — contrato genérico de costos para capacidades externas.
 *
 * No conoce proveedores: una tool `metered` declara una tool de cotización
 * (`quoteToolId`) que debe devolver `cost_quote`; la ejecución puede devolver
 * `cost_actual`. El precio comercial al usuario es un campo futuro y NO se
 * calcula aquí.
 *
 * Unidades: USD. Montos no finitos o negativos se rechazan.
 */

import { canonicalJson } from './extensionApproval';

export const COST_CURRENCY = 'USD';
export const QUOTE_TTL_MS = 10 * 60 * 1000;
export const MAX_COST_USD = 10_000;

export type CostQuote = {
  amountUsd: number;
  currency: 'USD';
  expiresAt?: number;
  quoteId?: string;
};

export function normalizeUsd(value: unknown): number | null {
  const amount = typeof value === 'string' ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  return Math.min(amount, MAX_COST_USD);
}

function parseExpiry(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function parseJsonObject(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function candidateObjects(result: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const push = (value: unknown) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) out.push(value as Record<string, unknown>);
  };
  const root = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  push(root);
  push(root.structured);
  push(root.cost);
  push(parseJsonObject(root.text));
  const structured = root.structured as Record<string, unknown> | undefined;
  if (structured) {
    push(structured.cost);
    push(structured.usage);
  }
  return out;
}

/**
 * Extrae `cost_quote` de un resultado de actividad. Acepta `{amountUsd}` o
 * `{amount}`, y `currency` debe ser USD (por defecto USD si se omite).
 */
export function extractCostQuote(result: unknown): CostQuote | null {
  for (const candidate of candidateObjects(result)) {
    const raw = candidate.cost_quote;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const quote = raw as Record<string, unknown>;
    const amount = normalizeUsd(quote.amountUsd ?? quote.amount ?? quote.usd);
    if (amount === null) continue;
    const currency = typeof quote.currency === 'string' ? quote.currency.toUpperCase() : COST_CURRENCY;
    if (currency !== COST_CURRENCY) continue;
    return {
      amountUsd: amount,
      currency: COST_CURRENCY,
      ...(parseExpiry(quote.expiresAt) !== undefined ? { expiresAt: parseExpiry(quote.expiresAt) } : {}),
      ...(typeof quote.quoteId === 'string' && quote.quoteId.trim()
        ? { quoteId: quote.quoteId.trim().slice(0, 200) }
        : {}),
    };
  }
  return null;
}

/** Costo real reportado por el proveedor; `null` si no lo reporta. */
export function extractActualCost(result: unknown): number | null {
  for (const candidate of candidateObjects(result)) {
    const direct = normalizeUsd(
      candidate.actualCostUsd ?? candidate.actualUsd ?? candidate.costUsd,
    );
    if (direct !== null) return direct;
    for (const key of ['cost_actual', 'actual']) {
      const raw = candidate[key];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const record = raw as Record<string, unknown>;
      const amount = normalizeUsd(record.amountUsd ?? record.amount ?? record.usd);
      if (amount !== null) return amount;
    }
  }
  return null;
}

/** Precio comercial futuro; hoy ningún proveedor lo emite. */
export function extractCommercialPrice(result: unknown): number | null {
  for (const candidate of candidateObjects(result)) {
    const direct = normalizeUsd(candidate.commercialPriceUsd ?? candidate.commercialUsd);
    if (direct !== null) return direct;
    const raw = candidate.commercial_price;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const amount = normalizeUsd(record.amountUsd ?? record.amount ?? record.usd);
    if (amount !== null) return amount;
  }
  return null;
}

/** Args que se envían a la tool de cotización (proyección declarada). */
export function pickQuoteArgs(args: unknown, keys: unknown): Record<string, unknown> {
  const source = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  if (!Array.isArray(keys) || !keys.length) return source;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(source, key)) {
      out[key] = source[key];
    }
  }
  return out;
}

/**
 * Construye los args de la tool de cotización desde la operación autorizada:
 * proyecta los args declarados y añade los estáticos del registro (p. ej.
 * `media_type`), que siempre ganan para que el modelo no pueda cambiarlos.
 */
export function buildQuoteToolArgs(
  targetTool: { quoteArgKeys?: string[]; quoteArgs?: Record<string, unknown> },
  args: unknown,
): Record<string, unknown> {
  return {
    ...pickQuoteArgs(args, targetTool.quoteArgKeys),
    ...(targetTool.quoteArgs ?? {}),
  };
}

export function quoteExpiresAt(quote: CostQuote, finishedAt: string | undefined): number {
  if (quote.expiresAt !== undefined) return quote.expiresAt;
  const finished = finishedAt ? Date.parse(finishedAt) : NaN;
  return (Number.isFinite(finished) ? finished : Date.now()) + QUOTE_TTL_MS;
}

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export type BudgetDecision =
  | { ok: true; remainingUsd: number; capUsd: number }
  | { ok: false; code: 'budget_cap_not_configured' | 'budget_exceeded'; message: string; capUsd: number; remainingUsd: number };

/**
 * Regla pura de tope: reservado + liquidado + nuevo monto no puede superar el
 * tope diario configurado. Sin tope no hay autorización (falla cerrado).
 */
export function decideBudgetReservation(input: {
  capUsd: number | null;
  reservedUsd: number;
  settledUsd: number;
  amountUsd: number;
}): BudgetDecision {
  if (input.capUsd === null || !Number.isFinite(input.capUsd) || input.capUsd <= 0) {
    return {
      ok: false,
      code: 'budget_cap_not_configured',
      message: 'No hay un tope diario configurado para operaciones con costo.',
      capUsd: 0,
      remainingUsd: 0,
    };
  }
  const used = Math.max(0, input.reservedUsd) + Math.max(0, input.settledUsd);
  const remaining = Math.max(0, input.capUsd - used);
  if (input.amountUsd > remaining + 1e-9) {
    return {
      ok: false,
      code: 'budget_exceeded',
      message: `La operación excede el presupuesto diario disponible (${remaining.toFixed(4)} USD).`,
      capUsd: input.capUsd,
      remainingUsd: remaining,
    };
  }
  return { ok: true, remainingUsd: Math.max(0, remaining - input.amountUsd), capUsd: input.capUsd };
}

/** Firma canónica de args para vincular cotización ↔ operación. */
export function quoteArgsCanonical(args: unknown): string {
  return canonicalJson(args ?? {});
}
