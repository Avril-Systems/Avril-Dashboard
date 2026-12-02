'use client';

import { Handshake, LifeBuoy, Megaphone, Radar, type LucideIcon } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { HARNESS_CATALOG, type HarnessType } from '@/convex/lib/harnessActivities';
import type { HomeCopy } from '@/lib/home-copy';
import { cn } from '@/lib/utils';

const HARNESS_ICONS: Record<HarnessType, LucideIcon> = {
  marketing: Megaphone,
  prospecting: Radar,
  b2b: Handshake,
  support: LifeBuoy,
};

/**
 * Catalog of the four native harnesses. Capabilities are read from the shared
 * harness catalog (the same one the assignment UI validates against), so the
 * list never drifts from what actually executes.
 */
export function HarnessLibraryPanel({ t }: { t: HomeCopy }) {
  const h = t.harnesses;

  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className={cn(avrilTypography.section, 'text-lg md:text-xl')}>{h.title}</h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{h.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {h.items.map((item) => {
          const Icon = HARNESS_ICONS[item.key];
          const capabilities = HARNESS_CATALOG[item.key].activities.map((activity) => activity.key);

          return (
            <GlassPanel key={item.key} className="flex flex-col gap-4 p-5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-raised">
                <Icon size={17} className="text-brand" aria-hidden />
              </div>

              <div className="space-y-1.5">
                <h3 className={cn(avrilTypography.card, 'text-base text-foreground')}>{item.name}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
              </div>

              <div className="space-y-1.5">
                <p className="font-heading text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                  {h.capabilities}
                </p>
                <ul className="flex flex-wrap gap-1.5">
                  {capabilities.map((capability) => (
                    <li
                      key={capability}
                      className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                    >
                      {capability}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
                <span className="rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-heading text-[10px] text-brand">
                  {h.runtimeNative}
                </span>
                <span className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5 font-heading text-[10px] text-muted-foreground">
                  {h.runtimeExternal}
                </span>
              </div>
            </GlassPanel>
          );
        })}
      </div>

      <p className="rounded-xl border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        {h.note}
      </p>
    </section>
  );
}
