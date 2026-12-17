import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-px text-[11px] font-medium leading-4 [&_svg]:size-3',
  {
    variants: {
      tone: {
        neutral: 'border-border bg-muted/60 text-muted-foreground',
        primary: 'border-primary/25 bg-primary/12 text-primary',
        ok: 'border-ok/25 bg-ok/12 text-ok',
        warn: 'border-warn/25 bg-warn/12 text-warn',
        run: 'border-run/25 bg-run/12 text-run',
        bad: 'border-destructive/25 bg-destructive/12 text-destructive',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export function Badge({ className, tone, ...props }: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
