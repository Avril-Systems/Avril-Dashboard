'use client';

import { cn } from '@/lib/utils';
import { useLanguage } from './language-context';

export type CapabilityStatusValue = 'live' | 'soon';

/**
 * Small marker that separates what ships today from what is still being built.
 * Labels live in `landing-copy` (`status`), so ES/EN stay in sync.
 */
export function CapabilityStatus({
  status,
  className,
}: {
  status: CapabilityStatusValue;
  className?: string;
}) {
  const { t } = useLanguage();
  const isLive = status === 'live';

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-heading text-[10px] uppercase tracking-[0.1em]',
        isLive
          ? 'border-brand/30 bg-brand/10 text-brand'
          : 'border-border/70 bg-surface/60 text-muted-foreground',
        className
      )}
    >
      <span className={cn('h-1 w-1 rounded-full', isLive ? 'bg-brand' : 'bg-muted-foreground/60')} />
      {isLive ? t.status.available : t.status.inDevelopment}
    </span>
  );
}
