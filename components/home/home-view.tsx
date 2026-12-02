'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Building2, RefreshCw, TriangleAlert } from 'lucide-react';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { CosmicButton } from '@/components/ui/cosmic-button';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { avrilTypography } from '@/lib/avril-tokens';
import { homeCopy, type HomeCopy, type HomeLanguage } from '@/lib/home-copy';
import { cn } from '@/lib/utils';
import { ORCHESTRATION_DEMO_SHARED_ORG } from '@/src/lib/orchestrationDemoScope';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
/** Only existing creation path: the founder flow picks idea or opportunities. */
const CREATE_ORGANIZATION_HREF = '/start';
const LANGUAGE_STORAGE_KEY = 'avril.home.language';

type OrganizationSummary = {
  _id: string;
  companyName?: string;
  chatTitle?: string;
  status?: string;
  agentCount?: number;
  updatedAt?: string;
};

function companyLabel(org: OrganizationSummary, untitled: string) {
  const raw = org.companyName?.trim() || org.chatTitle?.trim() || '';
  if (!raw) return untitled;
  // Older rows still carry Venice template titles ("# Agent brief …").
  if (/^#?\s*agent\s*brief\b/i.test(raw)) return untitled;
  return raw;
}

function statusLabel(t: HomeCopy, status?: string) {
  if (!status) return '—';
  const labels = t.status as Record<string, string>;
  return labels[status] ?? status;
}

function statusTone(status?: string) {
  switch (status) {
    case 'active':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'spawning':
    case 'queued':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
    case 'failed':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    default:
      return 'border-border/60 bg-surface/50 text-muted-foreground';
  }
}

function formatUpdated(iso: string | undefined, language: HomeLanguage) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(language === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'medium' }).format(date);
}

function OrganizationCard({
  org,
  t,
  language,
}: {
  org: OrganizationSummary;
  t: HomeCopy;
  language: HomeLanguage;
}) {
  const agents = org.agentCount ?? 0;
  const agentLabel = agents === 1 ? t.agent : t.agents;
  const updated = formatUpdated(org.updatedAt, language);

  return (
    <GlassPanel className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-raised">
            <Building2 size={17} className="text-brand" aria-hidden />
          </div>
          <h3 className={cn(avrilTypography.card, 'truncate text-base text-foreground')}>
            {companyLabel(org, t.untitled)}
          </h3>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full border px-2 py-0.5 font-heading text-[10px] uppercase tracking-wide',
            statusTone(org.status)
          )}
        >
          {statusLabel(t, org.status)}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5">
          {agents} {agentLabel}
        </span>
        {updated && (
          <span className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5">
            {t.updated} · {updated}
          </span>
        )}
      </div>

      <div className="mt-auto pt-1">
        <Link
          href={`/agents/office?sessionId=${encodeURIComponent(org._id)}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 font-heading text-xs text-brand transition-colors hover:bg-brand/25"
        >
          {t.open}
          <ArrowUpRight size={13} aria-hidden />
        </Link>
      </div>
    </GlassPanel>
  );
}

function LoadingState({ t }: { t: HomeCopy }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
      <span className="sr-only">{t.loading}</span>
      {[0, 1, 2].map((i) => (
        <GlassPanel key={i} className="flex flex-col gap-4 p-5" showBrandLine={false}>
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-surface-raised" />
            <div className="h-3.5 w-2/3 animate-pulse rounded-full bg-surface-raised" />
          </div>
          <div className="h-2.5 w-1/2 animate-pulse rounded-full bg-surface-raised/70" />
          <div className="mt-auto h-7 w-32 animate-pulse rounded-full bg-brand/10" />
        </GlassPanel>
      ))}
    </div>
  );
}

export function HomeView() {
  const [language, setLanguage] = useState<HomeLanguage>('en');
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const t = homeCopy[language];

  useEffect(() => {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'en' || stored === 'es') setLanguage(stored);
  }, []);

  const changeLanguage = useCallback((next: HomeLanguage) => {
    setLanguage(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      /* private mode: keep in-memory language */
    }
  }, []);

  const refresh = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const headers: Record<string, string> = {};
        if (DASHBOARD_TOKEN) headers['x-dashboard-token'] = DASHBOARD_TOKEN;

        const res = await fetch('/api/orchestration/sessions?limit=50', {
          cache: 'no-store',
          credentials: 'include',
          headers,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (!res.ok) {
          setError(data?.error?.message || `HTTP ${res.status}`);
          setOrganizations([]);
          return;
        }
        setOrganizations(Array.isArray(data.sessions) ? data.sessions : []);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Network error');
        setOrganizations([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const showInitialLoading = loading && organizations.length === 0;
  const showErrorState = Boolean(error) && !loading && organizations.length === 0;
  const showEmptyState = !loading && !error && organizations.length === 0;
  const countLabel = organizations.length === 1 ? t.organization : t.organizations;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-10 font-sans">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <Eyebrow>{t.eyebrow}</Eyebrow>
          <h1 className={cn(avrilTypography.display, 'text-2xl md:text-3xl')}>{t.title}</h1>
          <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{t.subtitle}</p>
          {!loading && !error && organizations.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {organizations.length} {countLabel}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-border/70 bg-surface/60 p-0.5 text-xs">
            {(['en', 'es'] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => changeLanguage(code)}
                aria-pressed={language === code}
                className={cn(
                  'rounded-full px-2.5 py-1 uppercase transition-colors',
                  language === code
                    ? 'bg-brand/20 text-brand'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {code}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            aria-label={t.refresh}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-surface/60 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw size={15} className={cn(loading && 'animate-spin')} aria-hidden />
          </button>

          <CosmicButton href={CREATE_ORGANIZATION_HREF}>{t.create}</CosmicButton>
        </div>
      </header>

      {ORCHESTRATION_DEMO_SHARED_ORG && (
        <p className="rounded-xl border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
          {t.demoNote}
        </p>
      )}

      {error && organizations.length > 0 && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          {t.errorTitle} · {error}
        </p>
      )}

      {showInitialLoading && <LoadingState t={t} />}

      {showErrorState && (
        <GlassPanel className="flex flex-col items-center gap-4 px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10">
            <TriangleAlert size={18} className="text-rose-300" aria-hidden />
          </div>
          <div className="space-y-2">
            <h2 className={cn(avrilTypography.section, 'text-lg')}>{t.errorTitle}</h2>
            <p className="mx-auto max-w-md break-words font-mono text-[11px] leading-relaxed text-muted-foreground">
              {error}
            </p>
          </div>
          <MarketingBrandButton label={t.retry} onClick={refresh} motion="calm" />
        </GlassPanel>
      )}

      {showEmptyState && (
        <GlassPanel className="flex flex-col items-center gap-4 px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-raised">
            <Building2 size={18} className="text-brand" aria-hidden />
          </div>
          <div className="space-y-2">
            <h2 className={cn(avrilTypography.section, 'text-lg')}>{t.emptyTitle}</h2>
            <p className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">{t.emptyBody}</p>
          </div>
          <CosmicButton href={CREATE_ORGANIZATION_HREF}>{t.emptyCta}</CosmicButton>
        </GlassPanel>
      )}

      {organizations.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {organizations.map((org) => (
            <OrganizationCard key={org._id} org={org} t={t} language={language} />
          ))}
        </div>
      )}
    </div>
  );
}
