'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Building2, CircleAlert, Pencil, Search } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const EDIT_KEYS = ['identity', 'website', 'value_proposition', 'ideal_customer'] as const;
const LABELS: Record<string, string> = {
  identity: 'Identidad',
  website: 'Sitio',
  value_proposition: 'Propuesta de valor',
  ideal_customer: 'Cliente ideal',
  business_model: 'Modelo de negocio',
  channels: 'Canales',
  products_services: 'Productos y servicios',
  resources_constraints: 'Recursos y restricciones',
};
const STATUS_LABELS: Record<string, string> = {
  confirmed: 'confirmado',
  researched: 'investigado',
  hypothesis: 'hipótesis',
  unknown: 'sin dato',
};

type Section = { key: string; values: string[]; status: string };
type Blueprint = { id?: string; name?: string; sections: Section[]; version?: number };
type Profile = { id: string; name: string; version: number; updatedAt: string; isDefault: boolean };
type Gaps = { missing?: string[]; pendingReview?: string[] };

export default function CompanyBlueprintCard({
  onAskOrchestrator,
  variant = 'default',
  sessionId,
}: {
  onAskOrchestrator: (prompt: string) => void;
  variant?: 'default' | 'sidebar';
  sessionId?: string;
}) {
  const [blueprint, setBlueprint] = useState<Blueprint | null>(null);
  const [gaps, setGaps] = useState<Gaps>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (sessionId) params.set('sessionId', sessionId);
      const res = await fetch(`/api/orchestration/blueprint${params.size ? `?${params}` : ''}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error?.message ?? 'No se pudo cargar el Blueprint.');
      setBlueprint(data.blueprint ?? null);
      setGaps(data.gaps ?? {});
      setProfiles(Array.isArray(data.blueprints) ? data.blueprints : []);
      setActiveProfileId(data.blueprint?.id ?? data.activeBlueprintId ?? null);
      const next: Record<string, string> = {};
      for (const section of data.blueprint?.sections ?? []) next[section.key] = (section.values ?? []).join('\n');
      setDraft(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cargar el Blueprint.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const sections = blueprint?.sections ?? [];
  const known = sections.filter((section) => section.status !== 'unknown' && (section.values?.length ?? 0) > 0);
  const missing = gaps.missing ?? sections.filter((section) => section.status === 'unknown').map((section) => section.key);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      for (const key of EDIT_KEYS) {
        const values = (draft[key] ?? '').split('\n').map((value) => value.trim()).filter(Boolean);
        const current = sections.find((section) => section.key === key);
        const status = values.length ? (current?.status === 'unknown' || !current ? 'researched' : current.status) : 'unknown';
        const res = await fetch('/api/orchestration/blueprint', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
          },
          body: JSON.stringify({
            action: values.length ? 'save' : 'mark_unknown',
            ...(sessionId ? { sessionId } : {}),
            key,
            values,
            status,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) throw new Error(data?.error?.message ?? `No se pudo guardar ${LABELS[key] ?? key}.`);
      }
      setEditing(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la tarjeta.');
    } finally {
      setSaving(false);
    }
  }

  async function selectProfile(nextId: string) {
    if (!sessionId || !nextId || nextId === activeProfileId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/orchestration/blueprint', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
        },
        body: JSON.stringify({ action: 'selectSession', sessionId, blueprintId: nextId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error?.message ?? 'No se pudo cargar el Blueprint en la sesión.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cargar el Blueprint en la sesión.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <GlassPanel
      className={cn(
        'space-y-3 p-4',
        variant === 'sidebar' && 'border-brand/35 text-foreground'
      )}
      style={
        variant === 'sidebar'
          ? {
              backgroundColor: 'color-mix(in oklab, var(--brand) 22%, #071018)',
              borderColor: 'color-mix(in oklab, var(--brand) 50%, transparent)',
            }
          : undefined
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={cn('font-heading text-[10px] uppercase tracking-[0.16em]', variant === 'sidebar' ? 'text-brand' : 'text-muted-foreground')}>
            {variant === 'sidebar' ? 'Source of truth · Company Blueprint' : '2 · Company Blueprint'}
          </p>
          <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm', variant === 'sidebar' && 'text-foreground')}>Lo que sabemos de tu empresa</h4>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Tarjeta persistente del workspace. No se vuelve a preguntar en cada sesión.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setEditing((value) => !value)}
            className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
          >
            <Pencil className="h-3 w-3" /> {editing ? 'Cerrar' : 'Editar'}
          </button>
          <Link href="/blueprint" className="inline-flex items-center gap-1 text-[10px] text-brand hover:underline">
            Blueprint completo <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {variant === 'sidebar' && sessionId && profiles.length > 1 && (
        <label className="flex items-center gap-2 rounded-lg border border-brand/25 bg-background/25 px-2.5 py-1.5 text-[10px] text-muted-foreground">
          <span className="shrink-0">Blueprint de la sesión</span>
          <select
            value={activeProfileId ?? ''}
            onChange={(event) => void selectProfile(event.target.value)}
            disabled={saving}
            className="min-w-0 flex-1 rounded border border-border/50 bg-background/70 px-1.5 py-1 text-[10px] text-foreground outline-none"
          >
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>{profile.name}{profile.isDefault ? ' · default' : ''}</option>
            ))}
          </select>
        </label>
      )}

      {loading && <p className="text-xs text-muted-foreground">Consultando la memoria empresarial…</p>}
      {error && <p className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-[11px] text-rose-200">{error}</p>}

      {!loading && (
        <>
          {known.length > 0 ? (
            <div className={cn('grid gap-2', variant === 'sidebar' ? 'grid-cols-1' : 'sm:grid-cols-2')}>
              {known.slice(0, 4).map((section) => (
                <div key={section.key} className="rounded-lg border border-border/50 bg-surface/30 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">{LABELS[section.key] ?? section.key}</p>
                    <span className="rounded-full bg-border/30 px-1.5 py-0.5 text-[9px] text-muted-foreground">{STATUS_LABELS[section.status] ?? section.status}</span>
                  </div>
                  <p className="mt-1 line-clamp-3 text-[11px] text-foreground/90">{section.values.join(' · ')}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border/60 bg-surface/20 px-3 py-3">
              <p className="inline-flex items-center gap-1.5 text-xs text-foreground"><Building2 className="h-3.5 w-3.5" /> Todavía no hay información empresarial confirmada.</p>
              <p className="mt-1 text-[11px] text-muted-foreground">Puedes completar la tarjeta o pedir al orquestador que investigue los huecos con las capacidades disponibles.</p>
            </div>
          )}

          {missing.length > 0 && (
            <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2">
              <p className="inline-flex items-center gap-1.5 text-[10px] text-amber-200"><CircleAlert className="h-3 w-3" /> Falta por resolver</p>
              <p className="mt-1 text-[10px] text-amber-100/80">{missing.map((key) => LABELS[key] ?? key).join(' · ')}</p>
            </div>
          )}

          {editing && (
            <div className={cn('grid gap-2 rounded-xl border border-border/60 bg-black/20 p-3', variant === 'sidebar' ? 'grid-cols-1' : 'sm:grid-cols-2')}>
              {EDIT_KEYS.map((key) => (
                <label key={key} className="space-y-1">
                  <span className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">{LABELS[key]}</span>
                  <textarea
                    rows={key === 'website' ? 1 : 2}
                    value={draft[key] ?? ''}
                    onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                    placeholder={key === 'website' ? 'https://…' : 'Un dato por línea'}
                    className="w-full resize-y rounded-lg border border-border/60 bg-surface/40 px-2 py-1.5 text-[11px] text-foreground outline-none focus:border-brand/50"
                  />
                </label>
              ))}
              <div className={cn('flex items-center justify-end gap-2', variant === 'sidebar' ? '' : 'sm:col-span-2')}>
                <button type="button" className="text-[11px] text-muted-foreground" onClick={() => setEditing(false)}>Cancelar</button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void save()}
                  className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:opacity-50"
                >
                  {saving ? 'Guardando…' : 'Guardar tarjeta'}
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-border/40 pt-2">
            <button
              type="button"
              onClick={() =>
                onAskOrchestrator(
                  'Revisa el Company Blueprint de este workspace. Primero usa lo que ya sabemos; si falta la URL, pídemela únicamente. Después investiga con tus capacidades de lectura (web-fetch/You.com) solo los huecos, sin inventar. Guarda lo verificable en el Blueprint, muéstrame qué encontraste y qué sigue faltando, y no vuelvas a preguntarme lo que ya está en la tarjeta.'
                )
              }
              className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-1 text-[10px] text-sky-200"
            >
              <Search className="h-3 w-3" /> Investigar huecos con el orquestador
            </button>
            <span className="text-[10px] text-muted-foreground">La tarjeta no bloquea el avance.</span>
          </div>
        </>
      )}
    </GlassPanel>
  );
}
