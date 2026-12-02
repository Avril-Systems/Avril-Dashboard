'use client';

import { BrainCircuit, Server, Terminal, type LucideIcon } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import type { HomeCopy } from '@/lib/home-copy';
import { cn } from '@/lib/utils';

const AGENT_ICONS: Record<string, LucideIcon> = {
  openclaw: Terminal,
  hermes: Server,
  deepseek: BrainCircuit,
};

/**
 * UI placeholder for external runtimes. No connection state is read or written:
 * every card is shown as "not connected" and the actions stay disabled until a
 * backend exists.
 */
export function ConnectedAgentsPanel({ t }: { t: HomeCopy }) {
  const a = t.agents;

  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className={cn(avrilTypography.section, 'text-lg md:text-xl')}>{a.title}</h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{a.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {a.items.map((item) => {
          const Icon = AGENT_ICONS[item.key] ?? Terminal;
          return (
            <GlassPanel key={item.key} className="flex flex-col gap-4 p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-raised">
                  <Icon size={17} className="text-brand" aria-hidden />
                </div>
                <span className="shrink-0 rounded-full border border-border/60 bg-surface/50 px-2 py-0.5 font-heading text-[10px] uppercase tracking-wide text-muted-foreground">
                  {a.notConnected}
                </span>
              </div>

              <div className="space-y-1.5">
                <h3 className={cn(avrilTypography.card, 'text-base text-foreground')}>{item.name}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled
                  title={a.note}
                  className="inline-flex cursor-not-allowed items-center justify-center rounded-full border border-brand/25 bg-brand/10 px-3 py-1.5 font-heading text-xs text-brand/60 opacity-70"
                >
                  {a.connect}
                </button>
                <button
                  type="button"
                  disabled
                  title={a.note}
                  className="inline-flex cursor-not-allowed items-center justify-center rounded-full border border-border/70 bg-surface/50 px-3 py-1.5 font-heading text-xs text-muted-foreground opacity-60"
                >
                  {a.manage}
                </button>
              </div>
            </GlassPanel>
          );
        })}
      </div>

      <p className="rounded-xl border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        {a.note}
      </p>
    </section>
  );
}
