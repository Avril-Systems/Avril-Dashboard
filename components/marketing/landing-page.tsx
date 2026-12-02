'use client';

import { MarketingNavbar } from './marketing-navbar';
import { MarketingHero } from './marketing-hero';
import { MarketingThreePillars } from './marketing-three-pillars';
import { MarketingDoors } from './marketing-doors';
import { MarketingOptional } from './marketing-optional';
import { MarketingHeritage } from './marketing-heritage';
import { MarketingFooter, MarketingFooterCTA } from './marketing-footer';

// Pricing is intentionally hidden until the new commercial model is defined.
// Copy and component are preserved: components/marketing/marketing-pricing.tsx
// import { MarketingPricing } from './marketing-pricing';

export function LandingPage() {
  return (
    <main className="min-h-screen bg-[var(--avril-canvas)] text-foreground">
      <MarketingNavbar />
      <MarketingHero />
      <MarketingThreePillars />
      <MarketingDoors />
      <MarketingOptional />
      <MarketingHeritage />
      <MarketingFooterCTA />
      <MarketingFooter />
    </main>
  );
}
