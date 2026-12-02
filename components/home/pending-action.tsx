'use client';

import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Action that is part of the interface but has no backend yet.
 * Rendered disabled with the pending reason as a tooltip.
 */
export function PendingActionButton({
  icon: Icon,
  label,
  hint,
  variant = 'ghost',
  className,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  variant?: 'ghost' | 'primary';
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled
      title={hint}
      aria-disabled="true"
      className={cn(
        'inline-flex cursor-not-allowed items-center gap-1.5 rounded-full border font-heading opacity-70',
        variant === 'primary'
          ? 'border-brand/30 bg-brand/10 px-3 py-1.5 text-[11px] text-brand/70'
          : 'border-border/70 bg-surface/50 px-2.5 py-1 text-[10px] text-muted-foreground',
        className
      )}
    >
      <Icon size={variant === 'primary' ? 13 : 11} aria-hidden />
      {label}
    </button>
  );
}
