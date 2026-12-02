'use client';

import { useLanguage } from './language-context';
import { MarketingNavbar } from './marketing-navbar';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { SectionBackdrop } from '@/components/patterns/section-backdrop';
import { MarketingBrandButton } from './marketing-brand-button';

/**
 * Holding page for the previous company-building vision.
 * Content is intentionally a "back soon" placeholder until the origin story is organized.
 */
export function OpportunityEnginePage() {
  const { t } = useLanguage();
  const p = t.opportunityEngine;

  return (
    <main className="min-h-screen bg-[var(--avril-canvas)] text-foreground">
      <MarketingNavbar />
      <SectionBackdrop variant="hero" className="min-h-screen bg-[var(--avril-canvas)]">
        <div className="mx-auto flex min-h-screen w-full max-w-3xl items-center justify-center px-6 pb-16 pt-28">
          <GlassPanel className="w-full p-8 text-center md:p-12">
            <div className="flex flex-col items-center gap-5">
              <Eyebrow>{p.eyebrow}</Eyebrow>
              <h1 className="text-balance text-3xl tracking-tight md:text-4xl lg:text-5xl">{p.title}</h1>
              <p className="max-w-xl text-pretty text-base leading-relaxed text-muted-foreground">
                {p.body}
              </p>
              <div className="mt-2">
                <MarketingBrandButton label={p.back} href="/" motion="calm" />
              </div>
            </div>
          </GlassPanel>
        </div>
      </SectionBackdrop>
    </main>
  );
}
